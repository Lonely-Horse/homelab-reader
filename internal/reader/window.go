package reader

import (
	"bytes"
	"unicode/utf8"
)

// Range 返回 [start, start+count) 附近的窗口。
//
// 契约（与 docs/01 §③⑤ 的澄清一致）：
//   - 起点不做向后回退：actualStart = alignRuneStart(clamp(start))，
//     若请求落在 UTF-8 续字节上，最多回退 3 字节到 rune 起点。
//     这样上一窗口的 next 作为下一次 start 时 actualStart == start，
//     连续请求满足 previous.next == next.start，超长单段也不会重叠。
//   - 终点 = min(actualStart+count, n)；若未到书尾，向前收缩到最后一个
//     '\n' 之后；窗口内无 '\n' 时收缩到完整 rune 末尾；若收缩后为空，
//     强制前进一个完整 rune，保证 start<n 时 next>start。
//   - start==n 返回空窗口、next==total、atEnd==true。
//   - 返回的 content 字节长度严格等于 next-actualStart。
func (t *Text) Range(start, count int64) (chunk []byte, actualStart, next int64, atEnd bool) {
	n := int64(len(t.Data))
	if start < 0 {
		start = 0
	}
	if start > n {
		start = n
	}
	if count <= 0 {
		count = 1
	}
	if start == n {
		return nil, n, n, true
	}

	actualStart = alignRuneStart(t.Data, start)
	end := actualStart + count
	if end > n {
		end = n
	}

	if end < n {
		window := t.Data[actualStart:end]
		if idx := bytes.LastIndexByte(window, '\n'); idx >= 0 {
			end = actualStart + int64(idx) + 1
		} else if cut := alignRuneEnd(t.Data, actualStart, end); cut > actualStart {
			end = cut
		} else {
			end = nextRuneEnd(t.Data, actualStart)
		}
	}
	return t.Data[actualStart:end], actualStart, end, end >= n
}

// alignRuneStart 向前跳到第一个 UTF-8 字符起点。
func alignRuneStart(data []byte, pos int64) int64 {
	n := int64(len(data))
	if pos > n {
		pos = n
	}
	for pos > 0 && pos < n && data[pos]&0xC0 == 0x80 {
		pos--
	}
	return pos
}

// alignRuneEnd 把 [start,end) 的末尾收缩到完整 rune 的结束位置。
// 返回最大的 e <= end，使 [start,e) 不以半个 rune 结尾。
func alignRuneEnd(data []byte, start, end int64) int64 {
	n := int64(len(data))
	if end > n {
		end = n
	}
	if end <= start {
		return start
	}
	if end == n {
		return n
	}
	for end > start && data[end]&0xC0 == 0x80 {
		end--
	}
	return end
}

// nextRuneEnd 返回从 pos 开始的下一个完整 rune 的结束位置（保证 > pos）。
func nextRuneEnd(data []byte, pos int64) int64 {
	n := int64(len(data))
	if pos >= n {
		return n
	}
	_, size := utf8.DecodeRune(data[pos:])
	if size <= 0 {
		size = 1
	}
	end := pos + int64(size)
	if end > n {
		end = n
	}
	return end
}
