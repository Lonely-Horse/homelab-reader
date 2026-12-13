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
	"math"
	"net/http"
)

// ProgressHandler: GET/POST /api/books/{id}/progress（契约 C/D）。
func ProgressHandler(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		getProgressHandler(w, r)
	case http.MethodPost:
		postProgressHandler(w, r)
	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
		w.Write([]byte("The method not allowed"))
	}
}

func getProgressHandler(w http.ResponseWriter, r *http.Request) {
	book, ok := ownedBook(w, r, false)
	if !ok {
		return
	}
	userID := r.Context().Value(middleware.UserIDKey).(int64)

	var p models.BookProgress
	err := database.DB.QueryRow(
		`SELECT pos,ch,percent,COALESCE(CAST(updated_at AS TEXT),'')
		 FROM book_progress WHERE user_id = ? AND book_id = ?`,
		userID, book.ID).Scan(&p.Pos, &p.Ch, &p.Percent, &p.UpdatedAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			writeJSON(w, http.StatusOK, models.BookProgress{})
			return
		}
		log.Printf("progress query book=%d failed: %v", book.ID, err)
		writeJSONError(w, http.StatusInternalServerError, "数据库查询失败")
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func postProgressHandler(w http.ResponseWriter, r *http.Request) {
	book, ok := ownedBook(w, r, false)
	if !ok {
		return
	}
	userID := r.Context().Value(middleware.UserIDKey).(int64)

	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	var req models.ProgressReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid json")
		return
	}

	// total 一律取规范化 UTF-8 文本字节数；非 TXT 无法加载时不设上限。
	var total int64
	if isTXTFile(book.FilePath) {
		if t, err := reader.Load(book.FilePath); err != nil {
			log.Printf("progress load %s failed: %v", book.FilePath, err)
		} else {
			total = int64(len(t.Data))
		}
	}

	pos := req.Pos
	if pos < 0 {
		pos = 0
	}
	if total > 0 && pos > total {
		pos = total
	}
	ch := req.Ch
	if ch < 0 {
		ch = 0
	}
	percent := 0.0
	if total > 0 {
		percent = math.Round(float64(pos)*100/float64(total)*10) / 10
	}

	_, err := database.DB.Exec(
		`INSERT INTO book_progress (user_id,book_id,pos,ch,percent,updated_at)
		 VALUES (?,?,?,?,?,CURRENT_TIMESTAMP)
		 ON CONFLICT(user_id,book_id) DO UPDATE SET
		   pos = excluded.pos, ch = excluded.ch,
		   percent = excluded.percent, updated_at = CURRENT_TIMESTAMP`,
		userID, book.ID, pos, ch, percent)
	if err != nil {
		log.Printf("progress upsert book=%d failed: %v", book.ID, err)
		writeJSONError(w, http.StatusInternalServerError, "进度保存失败")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
