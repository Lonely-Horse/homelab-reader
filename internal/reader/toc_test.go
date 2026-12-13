package reader

import (
	"bytes"
	"testing"
)

func TestBuildTOC(t *testing.T) {
	data := []byte("第一章 起点\n\n正文内容\n\n第二章 转折\n\n正文内容\n")
	got := buildTOC(data)
	if len(got) != 2 {
		t.Fatalf("chapters = %d, want 2: %+v", len(got), got)
	}
	if got[0].Title != "第一章 起点" || got[0].Pos != 0 {
		t.Fatalf("chapter0 = %+v", got[0])
	}
	wantPos := int64(bytes.Index(data, []byte("第二章 转折")))
	if got[1].Title != "第二章 转折" || got[1].Pos != wantPos {
		t.Fatalf("chapter1 = %+v, want pos %d", got[1], wantPos)
	}

	if n := len(buildTOC([]byte("第一章的内容很多，这不是标题。\n普通正文。\n"))); n != 0 {
		t.Fatalf("body text was mistaken as chapter, got %d", n)
	}
	if n := len(buildTOC(nil)); n != 0 {
		t.Fatalf("empty data produced chapters: %d", n)
	}
}
