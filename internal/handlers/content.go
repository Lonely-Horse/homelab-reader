package handlers

import (
	"database/sql"
	"encoding/json"
	"errors"
	"homelab-reader/internal/database"
	"homelab-reader/internal/middleware"
	"homelab-reader/internal/models"
	"homelab-reader/internal/reader"
	"log"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
)

const (
	defaultWindowBytes = 16384
	minWindowBytes     = 1024
	maxWindowBytes     = 131072
)

// fail 写纯文本错误，沿用旧接口的响应风格。
func fail(w http.ResponseWriter, status int, msg string) {
	w.WriteHeader(status)
	w.Write([]byte(msg))
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func writeJSONError(w http.ResponseWriter, status int, msg string) {
	body, _ := json.Marshal(map[string]string{"error": msg})
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	w.Write(body)
}

func parseBookID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid book id")
		return 0, false
	}
	return id, true
}

func isTXTFile(path string) bool {
	return strings.EqualFold(filepath.Ext(path), ".txt")
}

// ownedBook 校验归属（404），返回书籍记录。
func ownedBook(w http.ResponseWriter, r *http.Request, requireTXT bool) (models.Book, bool) {
	id, ok := parseBookID(w, r)
	if !ok {
		return models.Book{}, false
	}
	userID := r.Context().Value(middleware.UserIDKey).(int64)
	var b models.Book
	err := database.DB.QueryRow("SELECT id,title,filepath,format FROM books WHERE id = ? AND user_id = ?",
		id, userID).Scan(&b.ID, &b.Title, &b.FilePath, &b.Format)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			writeJSONError(w, http.StatusNotFound, "书籍不存在或已删除")
		} else {
			writeJSONError(w, http.StatusInternalServerError, "数据库查询失败")
		}
		return models.Book{}, false
	}
	if requireTXT && !isTXTFile(b.FilePath) {
		writeJSONError(w, http.StatusUnsupportedMediaType, "EPUB 暂不支持在线阅读")
		return models.Book{}, false
	}
	return b, true
}

// GetBookMetaHandler: GET /api/books/{id}/meta（契约 A）。
func GetBookMetaHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		fail(w, http.StatusMethodNotAllowed, "The Method isn't Get")
		return
	}
	book, ok := ownedBook(w, r, true)
	if !ok {
		return
	}
	t, err := reader.Load(book.FilePath)
	if err != nil {
		log.Printf("meta load %s failed: %v", book.FilePath, err)
		writeJSONError(w, http.StatusNotFound, "书籍不存在或已删除")
		return
	}

	userID := r.Context().Value(middleware.UserIDKey).(int64)
	var prog models.MetaProgress
	err = database.DB.QueryRow("SELECT pos,ch,percent FROM book_progress WHERE user_id = ? AND book_id = ?",
		userID, book.ID).Scan(&prog.Pos, &prog.Ch, &prog.Percent)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		log.Printf("meta progress query book=%d failed: %v", book.ID, err)
	}

	chapters := t.Toc().Chapters
	writeJSON(w, http.StatusOK, models.BookMeta{ID: book.ID, Title: book.Title, Format: book.Format,
		Total: int64(len(t.Data)), Encoding: t.Encoding, ParaMode: t.ParaMode,
		Chapters: chapters, Progress: prog})
}

// GetBookTextHandler: GET /api/books/{id}/text（契约 B）。
func GetBookTextHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		fail(w, http.StatusMethodNotAllowed, "The Method isn't Get")
		return
	}
	book, ok := ownedBook(w, r, true)
	if !ok {
		return
	}
	t, err := reader.Load(book.FilePath)
	if err != nil {
		log.Printf("text load %s failed: %v", book.FilePath, err)
		writeJSONError(w, http.StatusNotFound, "书籍不存在或已删除")
		return
	}

	start, ok := intQuery(w, r, "start", 0)
	if !ok {
		return
	}
	count, ok := intQuery(w, r, "bytes", defaultWindowBytes)
	if !ok {
		return
	}
	if count < minWindowBytes {
		count = minWindowBytes
	}
	if count > maxWindowBytes {
		count = maxWindowBytes
	}

	chunk, actualStart, next, atEnd := t.Range(start, count)
	writeJSON(w, http.StatusOK, models.TextWindow{Content: string(chunk), Start: actualStart,
		Next: next, AtEnd: atEnd, Total: int64(len(t.Data))})
}

// GetBookContentHandler: 旧接口 GET /api/books/{id}/content（deprecated）。
// 行为与 /text 一致，参数名为 offset/length，响应保留 is_end。
func GetBookContentHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		fail(w, http.StatusMethodNotAllowed, "The Method isn't Get")
		return
	}
	book, ok := ownedBook(w, r, true)
	if !ok {
		return
	}
	t, err := reader.Load(book.FilePath)
	if err != nil {
		log.Printf("content load %s failed: %v", book.FilePath, err)
		writeJSONError(w, http.StatusNotFound, "书籍不存在或已删除")
		return
	}

	offset, ok := intQuery(w, r, "offset", 0)
	if !ok {
		return
	}
	length, ok := intQuery(w, r, "length", defaultWindowBytes)
	if !ok {
		return
	}
	if length <= 0 {
		length = defaultWindowBytes
	}
	if length > 1<<20 {
		length = 1 << 20
	}

	chunk, actualStart, next, atEnd := t.Range(offset, length)
	writeJSON(w, http.StatusOK, models.ContentResp{Content: string(chunk), IsEnd: atEnd,
		Start: actualStart, Next: next, Total: int64(len(t.Data))})
}

// intQuery 读取整数查询参数；缺省用 def，非整数写 400 并返回 false。
func intQuery(w http.ResponseWriter, r *http.Request, name string, def int64) (int64, bool) {
	raw := r.URL.Query().Get(name)
	if raw == "" {
		return def, true
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid "+name)
		return 0, false
	}
	return v, true
}
