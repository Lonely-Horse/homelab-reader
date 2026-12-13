package reader

import (
	"errors"
	"os"
	"strings"
)

// 段落模式：有的 TXT 每行就是一段（老盗版书常见），
// 有的用空行分隔段落、段内用单换行硬折行（新排版的 TXT）。
const (
	ParaLine  = "line"
	ParaBlank = "blank"
)

type Chapter struct {
	Title string `json:"title"`
	Pos   int64  `json:"pos"` // 该章节标题在规范化文本中的字节偏移
}

type Text struct {
	Data     []byte // 规范化后的 UTF-8 文本；所有偏移都基于它
	Encoding string
	ParaMode string
	Chapters []Chapter
}

type Toc struct {
	Total    int64     `json:"total"`
	Encoding string    `json:"encoding"`
	ParaMode string    `json:"para_mode"`
	Chapters []Chapter `json:"chapters"`
}

var errEmptyBook = errors.New("book is empty")

// Load 读取并规范化一本书。传进来的 path 可以是旧文件（GBK/UTF-16），
// 返回值中的 Data 一定是 UTF-8 + 统一换行后的文本。
// 解码 + 规范化的结果按 path+mtime+size 缓存（见 cache.go）。
func Load(path string) (*Text, error) {
	fi, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if t := cacheGet(path, fi.ModTime(), fi.Size()); t != nil {
		return t, nil
	}

	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	if len(raw) == 0 {
		return nil, errEmptyBook
	}

	dec := Decode(raw)
	text := Normalize(dec.Text)
	if strings.TrimSpace(text) == "" {
		return nil, errEmptyBook
	}

	t := &Text{
		Data:     []byte(text),
		Encoding: dec.Encoding,
		ParaMode: detectParaMode([]byte(text)),
	}
	t.Chapters = buildTOC(t.Data)
	cachePut(path, fi.ModTime(), fi.Size(), t)
	return t, nil
}

func (t *Text) Toc() Toc {
	chapters := t.Chapters
	if chapters == nil {
		chapters = []Chapter{}
	}
	return Toc{
		Total:    int64(len(t.Data)),
		Encoding: t.Encoding,
		ParaMode: t.ParaMode,
		Chapters: chapters,
	}
}

func (t *Text) Percent(pos int64) float64 {
	if len(t.Data) == 0 {
		return 0
	}
	if pos < 0 {
		pos = 0
	}
	if pos > int64(len(t.Data)) {
		pos = int64(len(t.Data))
	}
	return float64(pos) * 100 / float64(len(t.Data))
}

// ReadTXTChunk 保留旧接口：按 UTF-8 安全边界返回一段文本。
// 旧客户端仍可调用 /api/books/{id}/content，但建议使用 /text 窗口接口。
func ReadTXTChunk(path string, offset, length int64) ([]byte, error) {
	t, err := Load(path)
	if err != nil {
		return nil, err
	}
	chunk, _, _, _ := t.Range(offset, length)
	return chunk, nil
}
