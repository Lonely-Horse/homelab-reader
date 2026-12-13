package models

import (
	"encoding/xml"
	"homelab-reader/internal/reader"
	"time"
)

// 建表时候需要使用的结构体
type User struct {
	ID           int64     `json:"id"`
	Role         string    `json:"role"`
	Username     string    `json:"username"`
	PasswordHash string    `json:"-"`
	CreatedAt    time.Time `json:"created_at"`
}

type Session struct {
	ID        int64     `json:"id"`
	UserID    int64     `json:"user_id"`
	Token     string    `json:"session_token"`
	ExpiresAt time.Time `json:"expires_at"`
}

type RSSFeed struct {
	ID        int64     `json:"id"`
	Title     string    `json:"title"`
	URL       string    `json:"url"`
	Category  string    `json:"category"`
	CreatedAt time.Time `json:"created_at"`
}

type Book struct {
	ID          int64     `json:"id"`
	Title       string    `json:"title"`
	UserID      int64     `json:"user_id"`
	FilePath    string    `json:"file_path"`
	Format      string    `json:"format"`
	Size        int64     `json:"size"`
	Encoding    string    `json:"encoding"`     // 原始编码，空值也序列化
	Progress    float64   `json:"progress"`     // 0-100，书架显示用
	ProgressPos int64     `json:"progress_pos"` // 规范化文本中的字节偏移
	CreatedAt   time.Time `json:"created_at"`
}

type BookProgress struct {
	Pos       int64   `json:"pos"`
	Ch        int64   `json:"ch"`
	Percent   float64 `json:"percent"`
	UpdatedAt string  `json:"updated_at"`
}

type MetaProgress struct {
	Pos     int64   `json:"pos"`
	Ch      int64   `json:"ch"`
	Percent float64 `json:"percent"`
}

// BookMeta 是 GET /api/books/{id}/meta 的响应。
type BookMeta struct {
	ID       int64            `json:"id"`
	Title    string           `json:"title"`
	Format   string           `json:"format"`
	Total    int64            `json:"total"` // 规范化 UTF-8 文本字节数
	Encoding string           `json:"encoding"`
	ParaMode string           `json:"para_mode"`
	Chapters []reader.Chapter `json:"chapters"`
	Progress MetaProgress     `json:"progress"`
}

// TextWindow 是 GET /api/books/{id}/text 的响应。
type TextWindow struct {
	Content string `json:"content"`
	Start   int64  `json:"start"`
	Next    int64  `json:"next"`
	AtEnd   bool   `json:"at_end"`
	Total   int64  `json:"total"`
}

type ProgressReq struct {
	Pos int64 `json:"pos"`
	Ch  int64 `json:"ch"`
}

// 构建RSS的整体结构体,用于实际解析xml数据
type RSSItem struct {
	Title       string `xml:"title" json:"title"`
	Link        string `xml:"link" json:"link"`
	Description string `xml:"description" json:"description"`
	PubDate     string `xml:"pubDate" json:"pub_date"`
}

type RSSChannel struct {
	Title string    `xml:"title"`
	Items []RSSItem `xml:"item"`
}

type RssFeed struct {
	XMLName xml.Name   `xml:"rss"`
	Channel RSSChannel `xml:"channel"`
}

type RssFailure struct {
	URL   string `json:"url"`
	Error string `json:"error"`
}

type RssFeedOutput struct {
	ID       int64     `json:"id"`
	Title    string    `json:"title"`
	URL      string    `json:"url"`
	Category string    `json:"category"`
	Items    []RSSItem `json:"items"`
}

type RssFetchResult struct {
	Feeds    []RssFeedOutput `json:"feeds"`
	Failures []RssFailure    `json:"failures"`
}

type FeedRec struct {
	ID                   int64
	Title, URL, Category string
}

// 鉴权时，使用的结构体
type RegisterReq struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type LoginReq struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type AddResult struct {
	Title string `json:"title"`
	OK    bool   `json:"ok"`
	Error string `json:"error,omitempty"`
}

// ContentResp 是旧版 GET /api/books/{id}/content 的响应（deprecated）。
type ContentResp struct {
	Content string `json:"content"`
	IsEnd   bool   `json:"is_end"`
	Start   int64  `json:"start"`
	Next    int64  `json:"next"`
	Total   int64  `json:"total"`
}
