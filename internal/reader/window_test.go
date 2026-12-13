package reader

import (
	"bytes"
	"strings"
	"testing"
	"unicode/utf8"
)

func buildWindowFixture() []byte {
	var b strings.Builder
	b.WriteString("第一章 起点\n\n")
	for i := 0; i < 30; i++ {
		b.WriteString(strings.Repeat("这是第一段文字，用来测试分页窗口是否连续。", 8))
		b.WriteString("\n\n")
	}
	b.WriteString("第二章 转折\n\n")
	// 超长单段（>30KB）且内部没有任何换行，只能按 rune 边界切窗口。
	b.WriteString(strings.Repeat("超长单段没有换行只有汉字与标点。", 2000))
	b.WriteString("\n\n结尾短段\n")
	return []byte(b.String())
}

func TestRange(t *testing.T) {
	data := buildWindowFixture()
	total := int64(len(data))
	txt := &Text{Data: data}

	var got bytes.Buffer
	start := int64(0)
	for steps := 0; ; steps++ {
		if steps > len(data)/1024+10 {
			t.Fatalf("no progress after %d windows (start=%d, total=%d)", steps, start, total)
		}
		chunk, actual, next, atEnd := txt.Range(start, 4096)
		if actual != start {
			t.Fatalf("window start mismatch: requested %d, actual %d", start, actual)
		}
		if int64(len(chunk)) != next-actual {
			t.Fatalf("content bytes = %d, next-start = %d", len(chunk), next-actual)
		}
		if !utf8.Valid(chunk) {
			t.Fatalf("window [%d,%d) is not valid UTF-8", actual, next)
		}
		if bytes.ContainsRune(chunk, utf8.RuneError) {
			t.Fatalf("window [%d,%d) contains U+FFFD", actual, next)
		}
		got.Write(chunk)

		if atEnd {
			if next != total {
				t.Fatalf("at_end but next=%d total=%d", next, total)
			}
			break
		}
		if next <= start {
			t.Fatalf("window did not advance: start=%d next=%d", start, next)
		}
		start = next
	}

	if !bytes.Equal(got.Bytes(), data) {
		t.Fatalf("concatenated windows = %d bytes, want %d", got.Len(), len(data))
	}

	// start == total：空窗口、下一个位置仍是 total、at_end。
	chunk, actual, next, atEnd := txt.Range(total, 4096)
	if len(chunk) != 0 || actual != total || next != total || !atEnd {
		t.Fatalf("window at total = (%d bytes, %d, %d, %v)", len(chunk), actual, next, atEnd)
	}
	// start > total：夹到 total。
	_, actual, next, atEnd = txt.Range(total+100, 4096)
	if actual != total || next != total || !atEnd {
		t.Fatalf("window beyond total = (%d, %d, %v)", actual, next, atEnd)
	}
}

func TestRangeRuneBoundary(t *testing.T) {
	txt := &Text{Data: []byte("中文测试")}

	// 请求落在 UTF-8 续字节上：只回退到 rune 起点。
	chunk, actual, next, atEnd := txt.Range(1, 1024)
	if actual != 0 || !utf8.Valid(chunk) || string(chunk) != "中文测试" || !atEnd || next != 12 {
		t.Fatalf("continuation start = (%q, %d, %d, %v)", chunk, actual, next, atEnd)
	}

	// 小窗口且无换行：强制前进一个完整 rune。
	chunk, actual, next, atEnd = txt.Range(1, 1)
	if actual != 0 || string(chunk) != "中" || next != 3 || atEnd {
		t.Fatalf("forced rune = (%q, %d, %d, %v)", chunk, actual, next, atEnd)
	}

	// 起点在普通字符中间但不在行首：不回退到行首（契约：不做向后回退）。
	lines := &Text{Data: []byte("abc\ndef\n")}
	_, actual, next, _ = lines.Range(1, 100)
	if actual != 1 || next != 8 {
		t.Fatalf("mid-line start = (%d, %d), want (1, 8)", actual, next)
	}

	// 窗口终点收缩到 '\n' 之后。
	chunk, actual, next, atEnd = lines.Range(0, 5)
	if actual != 0 || string(chunk) != "abc\n" || next != 4 || atEnd {
		t.Fatalf("line cut = (%q, %d, %d, %v)", chunk, actual, next, atEnd)
	}
}
