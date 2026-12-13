package handlers

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"homelab-reader/internal/database"
	"homelab-reader/internal/middleware"
	"homelab-reader/internal/models"
	"homelab-reader/internal/reader"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

func GetBooksHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		fail(w, http.StatusMethodNotAllowed, "The method isn't Get")
		return
	}

	userID := r.Context().Value(middleware.UserIDKey).(int64)
	query := `SELECT b.id,b.title,b.filepath,b.format,b.size,
	                 COALESCE(b.encoding,''),COALESCE(p.percent,0),COALESCE(p.pos,0),b.created_at
	          FROM books b
	          LEFT JOIN book_progress p ON p.book_id = b.id AND p.user_id = b.user_id
	          WHERE b.user_id = ?
	          ORDER BY b.id ASC`
	rows, err := database.DB.Query(query, userID)
	if err != nil {
		fail(w, http.StatusInternalServerError, "The database didn't select")
		return
	}
	defer rows.Close()

	books := []models.Book{}
	for rows.Next() {
		var b models.Book
		err := rows.Scan(&b.ID, &b.Title, &b.FilePath, &b.Format, &b.Size,
			&b.Encoding, &b.Progress, &b.ProgressPos, &b.CreatedAt)
		if err != nil {
			fail(w, http.StatusInternalServerError, "The rows didn't scan")
			return
		}
		books = append(books, b)
	}
	if err := rows.Err(); err != nil {
		fail(w, http.StatusInternalServerError, "The rows Scan have problem")
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(&books)
}

func UploadBooksHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		fail(w, http.StatusMethodNotAllowed, "The Method isn't Post")
		return
	}

	userID := r.Context().Value(middleware.UserIDKey).(int64)
	r.Body = http.MaxBytesReader(w, r.Body, 20<<20)
	if err := r.ParseMultipartForm(20 << 20); err != nil {
		fail(w, http.StatusInternalServerError, "The multipart is too big")
		return
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		fail(w, http.StatusBadRequest, "The file didn't find")
		return
	}
	defer file.Close()

	name := filepath.Base(header.Filename)
	ext := strings.ToLower(filepath.Ext(name))
	if ext != ".txt" { // 本版只收 TXT，EPUB 留在旧库但不可在线阅读
		fail(w, http.StatusBadRequest, "Only .txt allowed")
		return
	}

	token := make([]byte, 16)
	if _, err := io.ReadFull(rand.Reader, token); err != nil {
		fail(w, http.StatusBadRequest, "The read have some problem")
		return
	}
	filename := "book-" + hex.EncodeToString(token) + ext

	if err := os.MkdirAll("books", 0o755); err != nil {
		fail(w, http.StatusBadRequest, "The dir didn't create")
		return
	}
	dst, err := os.Create(filepath.Join("books", filename))
	if err != nil {
		fail(w, http.StatusBadRequest, "The file didn't create")
		return
	}
	defer dst.Close()
	if _, err := io.Copy(dst, file); err != nil {
		fail(w, http.StatusBadRequest, "The file didn't copy")
		return
	}

	filePath := filepath.Join("books", filename)
	info, err := os.Stat(filePath)
	if err != nil {
		log.Printf("stat failed: %v", err)
		fail(w, http.StatusBadRequest, "The file stat have problem")
		return
	}

	// 空文件/纯空白/不可读的 TXT 直接拒绝：删掉已落盘的文件，不写库。
	t, err := reader.Load(filePath)
	if err != nil {
		log.Printf("upload reject %s: %v", filePath, err)
		os.Remove(filePath)
		reader.Invalidate(filePath)
		fail(w, http.StatusBadRequest, "The file is empty or unreadable")
		return
	}

	res, err := database.DB.Exec(
		"INSERT INTO books (title,user_id,filepath,format,size,encoding,created_at) VALUES (?,?,?,?,?,?,CURRENT_TIMESTAMP)",
		name, userID, filePath, ext, info.Size(), t.Encoding)
	if err != nil {
		log.Printf("insert failed: %v", err)
		os.Remove(filePath)
		reader.Invalidate(filePath)
		fail(w, http.StatusInternalServerError, "The database didn't insert")
		return
	}
	newID, _ := res.LastInsertId()
	log.Printf("upload book=%d encoding=%s total=%d", newID, t.Encoding, len(t.Data))

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(map[string]int64{"id": newID})
}

func DeleteBooksHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		fail(w, http.StatusMethodNotAllowed, "The Method isn't delete")
		return
	}
	id, ok := parseBookID(w, r)
	if !ok {
		return
	}
	userID := r.Context().Value(middleware.UserIDKey).(int64)

	var filePath string
	err := database.DB.QueryRow("SELECT filepath FROM books WHERE id = ? AND user_id = ?", id, userID).Scan(&filePath)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			w.WriteHeader(http.StatusNotFound)
		} else {
			fail(w, http.StatusInternalServerError, "The database didn't select")
		}
		return
	}

	result, err := database.DB.Exec("DELETE FROM books WHERE id = ? AND user_id = ?", id, userID)
	if err != nil {
		fail(w, http.StatusInternalServerError, "The database didn't delete")
		return
	}
	rows, _ := result.RowsAffected()
	if rows == 0 {
		w.WriteHeader(http.StatusNotFound)
		return
	}

	// 行已删，先清缓存再删文件：删文件失败也不会留下占 LRU 的缓存条目。
	reader.Invalidate(filePath)
	if err := os.Remove(filePath); err != nil && !os.IsNotExist(err) {
		fail(w, http.StatusInternalServerError, "The file didn't remove")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func BooksHandler(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		GetBooksHandler(w, r)
	case http.MethodPost:
		UploadBooksHandler(w, r)
	default:
		fail(w, http.StatusMethodNotAllowed, "The method not allowed")
	}
}
