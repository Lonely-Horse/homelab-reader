package reader

import (
	"sync"
	"time"
)

/* ---------------- 内存缓存 ----------------
   大书（15MB 级）每次解码 + 规范化的代价不低，按 path+mtime+size 缓存。
   缓存上限 160MB / 8 本，超了按最久未使用淘汰。 */

type cacheEntry struct {
	modTime time.Time
	size    int64
	text    *Text
	used    time.Time
}

var (
	cacheMu    sync.Mutex
	cache      = make(map[string]*cacheEntry)
	cacheBytes int64
)

const (
	cacheMaxBytes = 160 << 20
	cacheMaxBooks = 8
)

// cacheGet 命中时刷新 used 时间，返回缓存文本；未命中返回 nil。
func cacheGet(path string, modTime time.Time, size int64) *Text {
	cacheMu.Lock()
	defer cacheMu.Unlock()
	e, ok := cache[path]
	if !ok || e.size != size || !e.modTime.Equal(modTime) {
		return nil
	}
	e.used = time.Now()
	return e.text
}

func cachePut(path string, modTime time.Time, size int64, t *Text) {
	cacheMu.Lock()
	defer cacheMu.Unlock()

	cacheBytes -= evictLocked(path)
	cache[path] = &cacheEntry{modTime: modTime, size: size, text: t, used: time.Now()}
	cacheBytes += int64(len(t.Data))

	for (cacheBytes > cacheMaxBytes || len(cache) > cacheMaxBooks) && len(cache) > 1 {
		oldestKey := ""
		var oldest time.Time
		for k, e := range cache {
			if k == path {
				continue
			}
			if oldestKey == "" || e.used.Before(oldest) {
				oldestKey, oldest = k, e.used
			}
		}
		if oldestKey == "" {
			break
		}
		cacheBytes -= int64(len(cache[oldestKey].text.Data))
		delete(cache, oldestKey)
	}
}

// evictLocked 删除指定 key 并返回释放的字节数；调用方必须持有 cacheMu。
func evictLocked(path string) int64 {
	if e, ok := cache[path]; ok {
		delete(cache, path)
		return int64(len(e.text.Data))
	}
	return 0
}

// Invalidate 在书籍被删除/覆盖后清掉缓存。
func Invalidate(path string) {
	cacheMu.Lock()
	cacheBytes -= evictLocked(path)
	cacheMu.Unlock()
}
