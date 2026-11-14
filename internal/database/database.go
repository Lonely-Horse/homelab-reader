package database

import (
	"database/sql"
	"log"

	_ "modernc.org/sqlite"
)

var DB *sql.DB

func createTables() error {
	// 直接制定建表的规则
	schema := `
	-- 1.用户表
	CREATE TABLE IF NOT EXISTS
	users (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		role TEXT DEFAULT 'user' NOT NULL,
		username TEXT UNIQUE NOT NULL,
		password_hash TEXT NOT NULL,
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP
	);

	--2.会话表 (session)
	CREATE TABLE IF NOT EXISTS
	sessions (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		user_id INTEGER NOT NULL,
		token TEXT UNIQUE NOT NULL,
		expires_at DATETIME NOT NULL,
		FOREIGN KEY (user_id)
		REFERENCES users(id) ON DELETE CASCADE
	);

	--3.RSS 订阅表
	CREATE TABLE IF NOT EXISTS
	rss_feeds (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		title TEXT NOT NULL,
		url TEXT UNIQUE NOT NULL,
		category TEXT NOT NULL,
		created_at DATETIME NOT NULL
	);

	--4.书籍元数据表
	CREATE TABLE IF NOT EXISTS
	books (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		title TEXT NOT NULL,
		user_id INTEGER NOT NULL,
		filepath TEXT NOT NULL,
		format TEXT NOT NULL,
		size INTEGER NOT NULL,
		created_at DATETIME NOT NULL,
		FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
		UNIQUE (user_id,filepath)
	);
	`

	//开始建表
	_, err := DB.Exec(schema)
	if err != nil {
		//失败的话，必须要关闭数据库，防止内存泄露
		DB.Close()
		return err
	}

	return nil
}

func InitDB(dbPath string) (*sql.DB, error) {
	// modernc 驱动名为 "sqlite"，PRAGMA 通过 _pragma= 逐条传入（不认 _journal_mode 这种写法）
	db, err := sql.Open("sqlite", "file:"+dbPath+"?_pragma=journal_mode(WAL)&_pragma=foreign_keys(ON)")
	if err != nil {
		return nil, err
	}

	//规定数据库同时并发申请为1
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)

	err = db.Ping()
	if err != nil {
		db.Close()
		return nil, err
	}

	DB = db

	err = createTables()
	if err != nil {
		db.Close()
		return nil, err
	}

	log.Println("[InitDB] Sqlite init successfully with WAL mode")
	return db, nil
}
