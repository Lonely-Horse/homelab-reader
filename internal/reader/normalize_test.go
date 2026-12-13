package reader

import (
	"strings"
	"testing"
)

func TestNormalize(t *testing.T) {
	in := "第一行\r\n第二行\r第三行\x00\t制表\n\n\n\n第四行  \n\n\n末行\n\n"
	want := "第一行\n第二行\n第三行  制表\n\n第四行\n\n末行"
	if got := Normalize(in); got != want {
		t.Fatalf("Normalize mismatch:\n got %q\nwant %q", got, want)
	}

	if got := Normalize("\uFEFF开头"); got != "开头" {
		t.Fatalf("BOM not stripped: %q", got)
	}
	if got := Normalize(" \n\n\t\n"); got != "" {
		t.Fatalf("blank text should normalize to empty, got %q", got)
	}
	if got := Normalize("保留行首缩进\n  后面一行"); got != "保留行首缩进\n  后面一行" {
		t.Fatalf("leading spaces should be kept: %q", got)
	}
}

func TestDetectParaMode(t *testing.T) {
	var blank strings.Builder
	blank.WriteString("第一章 起点\n\n")
	for i := 0; i < 30; i++ {
		blank.WriteString("这是第一段文字，用来测试分页窗口是否连续。这是第一段文字，用来测试分页窗口是否连续。\n\n")
	}
	if got := detectParaMode([]byte(blank.String())); got != ParaBlank {
		t.Fatalf("blank-paragraph text detected as %q", got)
	}

	var lines strings.Builder
	for i := 0; i < 30; i++ {
		lines.WriteString("每行就是一段的老书排版\n")
	}
	if got := detectParaMode([]byte(lines.String())); got != ParaLine {
		t.Fatalf("line-per-paragraph text detected as %q", got)
	}

	// 短篇硬折行散文：行数 <20，含空行，且每行较长 → 仍应判 blank。
	shortProse := "第一章 起点\n\n" +
		"这是第一段文字，用来测试分页窗口是否连续，这是一段较长的硬折行文本。\n" +
		"第二行继续同一段落，行尾没有标点直接换行，模拟老式硬折行排版。\n\n" +
		"第三段开始，同样分两行书写，每行都很长，平均远超十八个字符。\n" +
		"第四行继续同一段，最后在这里结束。\n"
	if got := detectParaMode([]byte(shortProse)); got != ParaBlank {
		t.Fatalf("short hard-wrapped prose detected as %q", got)
	}

	// 短诗：空行分段但每行只有 5 个字 → 应保留分行（line）。
	shortPoem := "床前明月光\n疑是地上霜\n\n举头望明月\n低头思故乡\n"
	if got := detectParaMode([]byte(shortPoem)); got != ParaLine {
		t.Fatalf("short poem detected as %q", got)
	}

	if got := detectParaMode([]byte("很短的一行\n")); got != ParaLine {
		t.Fatalf("short text detected as %q", got)
	}
}
