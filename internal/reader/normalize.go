package reader

import (
	"bytes"
	"strings"
	"unicode/utf8"
)

// Normalize 把解码后的文本规范化成阅读器内部格式：
//   - 换行统一为 \n（兼容 Windows / 老式 \r）
//   - 去掉 NUL、C0 控制符，Tab 转两个空格
//   - 去掉行尾空白、连续 3 个以上空行压缩成 1 个空行
//
// 保留行首空白（某些诗词/排版有意义），展示层再决定是否缩进。
func Normalize(text string) string {
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	text = strings.TrimPrefix(text, "\uFEFF")

	var b strings.Builder
	b.Grow(len(text))
	for _, r := range text {
		switch {
		case r == 0:
			continue
		case r == '\t':
			b.WriteString("  ")
		case r < 0x20 && r != '\n':
			continue
		default:
			b.WriteRune(r)
		}
	}

	lines := strings.Split(b.String(), "\n")
	out := make([]string, 0, len(lines))
	blank := 0
	for _, line := range lines {
		line = strings.TrimRight(line, " \u3000\u00A0\t")
		if line == "" {
			blank++
			if blank > 1 { // 最多保留一个空行（即段落间最多两个 \n）
				continue
			}
		} else {
			blank = 0
		}
		out = append(out, line)
	}
	// 去掉文件末尾多余的换行
	for len(out) > 0 && out[len(out)-1] == "" {
		out = out[:len(out)-1]
	}
	return strings.Join(out, "\n")
}

// detectParaMode 判断段落模型：空行分段（blank）还是每行一段（line）。
// 短篇不能只看行数：硬折行散文往往只有十几行，但空行分段且每行较长；
// 短诗同样有空行，但每行只有几个字，应保留分行。
func detectParaMode(data []byte) string {
	lines := int64(bytes.Count(data, []byte("\n"))) + 1
	if lines < 4 {
		return ParaLine
	}
	blanks := int64(bytes.Count(data, []byte("\n\n")))

	nonEmpty, runes := 0, 0
	for _, raw := range bytes.Split(data, []byte("\n")) {
		line := bytes.TrimSpace(raw)
		if len(line) == 0 {
			continue
		}
		nonEmpty++
		runes += utf8.RuneCountInString(string(line))
	}
	if nonEmpty == 0 {
		return ParaLine
	}
	avgRunes := float64(runes) / float64(nonEmpty)
	// 真正的“空行分段”文本，空行占比通常接近 50%，且单行较长；
	// 老书每行一段（空行占比低）或短诗（每行很短）都仍算 line。
	if float64(blanks)/float64(lines) >= 0.18 && avgRunes >= 18 {
		return ParaBlank
	}
	return ParaLine
}
