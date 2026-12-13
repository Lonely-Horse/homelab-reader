package reader

import (
	"strings"
	"testing"
	"unicode/utf16"

	"golang.org/x/text/encoding/simplifiedchinese"
	"golang.org/x/text/encoding/traditionalchinese"
	"golang.org/x/text/transform"
)

func encodeUTF16(s string, bigEndian bool) []byte {
	units := utf16.Encode([]rune(s))
	out := make([]byte, 0, len(units)*2)
	for _, u := range units {
		if bigEndian {
			out = append(out, byte(u>>8), byte(u))
		} else {
			out = append(out, byte(u), byte(u>>8))
		}
	}
	return out
}

func encodeWith(t *testing.T, enc transform.Transformer, s string) []byte {
	t.Helper()
	out, _, err := transform.Bytes(enc, []byte(s))
	if err != nil {
		t.Fatalf("encode fixture failed: %v", err)
	}
	return out
}

func TestDecode(t *testing.T) {
	simplified := "第一章 起点\n\n这是第一段文字，用来测试分页窗口是否连续。\n\n第二章 转折\n"
	traditional := "第一章 起點\n\n這是第一段文字，用來測試分頁視窗是否連續。這個問題我們來說明，國家與時間的變化。\n\n第二章 轉折\n"

	cases := []struct {
		name string
		raw  []byte
		enc  string
		text string
	}{
		{"utf8", []byte(simplified), EncUTF8, simplified},
		{"utf8-bom", append([]byte{0xEF, 0xBB, 0xBF}, []byte(simplified)...), EncUTF8, simplified},
		{"utf16le-bom", append([]byte{0xFF, 0xFE}, encodeUTF16(simplified, false)...), EncUTF16LE, simplified},
		{"utf16be-bom", append([]byte{0xFE, 0xFF}, encodeUTF16(simplified, true)...), EncUTF16BE, simplified},
		{"gb18030", encodeWith(t, simplifiedchinese.GB18030.NewEncoder(), simplified), EncGB18030, simplified},
		{"big5", encodeWith(t, traditionalchinese.Big5.NewEncoder(), traditional), EncBig5, traditional},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := Decode(c.raw)
			if got.Encoding != c.enc {
				t.Fatalf("encoding = %q, want %q", got.Encoding, c.enc)
			}
			if got.Text != c.text {
				t.Fatalf("text mismatch: got %d bytes, want %d bytes", len(got.Text), len(c.text))
			}
		})
	}
}

func TestDecodeEmpty(t *testing.T) {
	got := Decode(nil)
	if got.Encoding != EncUTF8 || got.Text != "" {
		t.Fatalf("Decode(nil) = %+v", got)
	}
}

func TestDecodeASCII(t *testing.T) {
	// 无 BOM 的 ASCII 文本不得被误判为 UTF-16。
	raw := []byte("hello world\nsecond line\n")
	got := Decode(raw)
	if got.Encoding != EncUTF8 || !strings.Contains(got.Text, "hello world") {
		t.Fatalf("Decode ascii = %+v", got)
	}
}
