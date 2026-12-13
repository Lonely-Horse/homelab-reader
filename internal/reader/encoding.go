package reader

import (
	"bytes"
	"unicode/utf8"

	"golang.org/x/text/encoding/unicode"
	"golang.org/x/text/transform"
)

// 常见编码。TXT 阅读器最大的兼容性问题是老文件多为 GBK/GB18030，
// 少数为 Big5 或带 BOM 的 UTF-16。这里统一在服务端探测并转成 UTF-8，
// 之后所有偏移、分页、进度都基于同一份规范化文本，不再有编码漂移。
const (
	EncUTF8    = "UTF-8"
	EncUTF16LE = "UTF-16LE"
	EncUTF16BE = "UTF-16BE"
	EncGB18030 = "GB18030"
	EncBig5    = "Big5"
	EncUnknown = "未知"
)

type Decoded struct {
	Text     string // 已去掉 BOM，但尚未做换行/空白规范化
	Encoding string
}

// Decode 把任意常见中文编码的 TXT 原始字节转成 UTF-8 字符串。
func Decode(raw []byte) Decoded {
	if len(raw) == 0 {
		return Decoded{Encoding: EncUTF8}
	}

	// 1) BOM 优先，最可靠
	switch {
	case bytes.HasPrefix(raw, []byte{0xEF, 0xBB, 0xBF}):
		return Decoded{Text: string(raw[3:]), Encoding: EncUTF8}
	case bytes.HasPrefix(raw, []byte{0xFF, 0xFE}):
		return decodeUTF16(raw[2:], unicode.LittleEndian, EncUTF16LE)
	case bytes.HasPrefix(raw, []byte{0xFE, 0xFF}):
		return decodeUTF16(raw[2:], unicode.BigEndian, EncUTF16BE)
	}

	// 2) 无 BOM 的 UTF-16：ASCII 字符会出现大量 0x00，按奇偶位比例判断
	if enc, ok := sniffUTF16(raw); ok {
		if enc == EncUTF16LE {
			return decodeUTF16(raw, unicode.LittleEndian, EncUTF16LE)
		}
		return decodeUTF16(raw, unicode.BigEndian, EncUTF16BE)
	}

	// 3) 合法 UTF-8 直接采用（很多“新 TXT”就是 UTF-8）
	if utf8.Valid(raw) {
		return Decoded{Text: string(raw), Encoding: EncUTF8}
	}

	// 4) 老文件：GB18030（兼容 GBK/GB2312）与 Big5 二选一。
	//    两个解码器都会把非法字节替换成 U+FFFD，用“替换符 + 常用汉字命中”打分。
	gb, gbScore := decodeGB18030(raw)
	b5, b5Score := decodeBig5(raw)
	if b5Score > gbScore {
		return Decoded{Text: b5, Encoding: EncBig5}
	}
	if gbScore > 0 {
		return Decoded{Text: gb, Encoding: EncGB18030}
	}
	// 5) 兜底：把非法字节替换掉，至少不崩
	return Decoded{Text: string(bytes.ToValidUTF8(raw, []byte("\uFFFD"))), Encoding: EncUnknown}
}

func decodeUTF16(raw []byte, order unicode.Endianness, name string) Decoded {
	dec := unicode.UTF16(order, unicode.IgnoreBOM).NewDecoder()
	out, _, err := transform.Bytes(dec, raw)
	if err != nil {
		return Decoded{Text: string(bytes.ToValidUTF8(raw, []byte("\uFFFD"))), Encoding: name}
	}
	return Decoded{Text: string(out), Encoding: name}
}

// sniffUTF16 通过 0x00 字节在奇偶位置的分布判断无 BOM 的 UTF-16。
func sniffUTF16(raw []byte) (string, bool) {
	sample := raw
	if len(sample) > 4096 {
		sample = sample[:4096]
	}
	if len(sample) < 4 {
		return "", false
	}
	var evenZero, oddZero, pairs int
	for i := 0; i+1 < len(sample); i += 2 {
		pairs++
		if sample[i] == 0 {
			evenZero++
		}
		if sample[i+1] == 0 {
			oddZero++
		}
	}
	if pairs == 0 {
		return "", false
	}
	// 小端：ASCII 的第二个字节为 0；大端反之。中文 UTF-16 两个字节都非零，
	// 所以只看比例，阈值放宽。
	if oddZero*100/pairs > 20 && evenZero*100/pairs < 5 {
		return EncUTF16LE, true
	}
	if evenZero*100/pairs > 20 && oddZero*100/pairs < 5 {
		return EncUTF16BE, true
	}
	return "", false
}
