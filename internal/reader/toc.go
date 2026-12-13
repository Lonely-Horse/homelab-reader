package reader

import (
	"bytes"
	"regexp"
	"strings"
)

// TOC 正则：章节标题必须“第N章/节/回/卷/部/篇/集”后跟空白或标点，
// 避免把“第一章的内容……”这种正文误判成标题。
var chapterRe = regexp.MustCompile(`^\s*(?:第\s*[0-9零一二三四五六七八九十百千万两〇]+\s*[章节回卷部篇集](?:\s|$|[：:、·\-—_])|(?:Chapter|CHAPTER)\s+[0-9]+(?:\s|$|[：:、·\-—])|(?:序章|序言|楔子|引子|尾声|后记|番外|前言|终章)(?:\s|$|[：:、·\-—]))`)

// buildTOC 扫描行首，返回章节标题及其在规范化文本中的字节偏移。
// 标题行长度上限 120 字节，避免把整段正文误判为标题。
func buildTOC(data []byte) []Chapter {
	chapters := make([]Chapter, 0, 256)
	var pos int64
	for pos < int64(len(data)) {
		idx := bytes.IndexByte(data[pos:], '\n')
		var end int64
		if idx < 0 {
			end = int64(len(data))
		} else {
			end = pos + int64(idx)
		}
		line := strings.TrimSpace(string(data[pos:end]))
		if len(line) > 0 && len(line) <= 120 && chapterRe.MatchString(line) {
			chapters = append(chapters, Chapter{Title: line, Pos: pos})
		}
		if idx < 0 {
			break
		}
		pos = end + 1
	}
	return chapters
}
