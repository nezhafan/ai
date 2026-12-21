package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io/fs"
	"mime"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/dhowden/tag"
	"github.com/wailsapp/wails/v3/pkg/application"
)

type Server struct {
	static http.Handler
	dev    http.Handler
	store  *Store
	app    *application.App
	client *http.Client

	openedFileMu sync.Mutex
	openedFile   string
}

func newServer(dist fs.FS, store *Store) *Server {
	// Wails 的 AssetFileServer 会把 /index.html 当作普通文件来读。
	// Android 端的小写资源桥会把 / 改写成 /index.html 再交给 Go，若用
	// http.FileServerFS，它会对 /index.html 返回 301 重定向到 ./，
	// Wails 的 Android JNI 桥只接受 200，结果整页加载失败（wails.localhost
	// 的网页无法加载）。因此静态资源统一交给 Wails 自己的资源处理器。
	s := &Server{static: application.AssetFileServerFS(dist), store: store, client: &http.Client{Timeout: 12 * time.Second}}
	// wails3 dev 会注入 FRONTEND_DEVSERVER_URL：把静态资源转发给 vite，API 仍由本地处理。
	if raw := os.Getenv("FRONTEND_DEVSERVER_URL"); raw != "" {
		if u, err := url.Parse(raw); err == nil && u.Host != "" {
			s.dev = httputil.NewSingleHostReverseProxy(u)
		}
	}
	return s
}

// queueOpenedFile 记住从系统「打开方式」传入的音频文件，等待前端读取。
func (s *Server) queueOpenedFile(path string) {
	if path == "" || !audioExts[strings.ToLower(filepath.Ext(path))] {
		return
	}
	s.openedFileMu.Lock()
	s.openedFile = path
	s.openedFileMu.Unlock()
}

func (s *Server) takeOpenedFile() string {
	s.openedFileMu.Lock()
	defer s.openedFileMu.Unlock()
	path := s.openedFile
	s.openedFile = ""
	return path
}

// 路径参数一律用 base64url 编码：Android 的资源处理器会丢掉 query string。
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Path
	switch {
	case p == "/api/bootstrap":
		s.bootstrap(w)
	case p == "/api/pick-folder":
		s.pickFolder(w, r)
	case p == "/api/opened-file":
		writeJSON(w, map[string]string{"path": s.takeOpenedFile()})
	case strings.HasPrefix(p, "/api/open/"):
		s.open(w, decode(p[len("/api/open/"):]))
	case strings.HasPrefix(p, "/api/remove-folder/"):
		s.removeFolder(w, decode(p[len("/api/remove-folder/"):]))
	case strings.HasPrefix(p, "/api/track/"):
		s.track(w, decode(p[len("/api/track/"):]))
	case strings.HasPrefix(p, "/api/tracks/"):
		s.tracks(w, decode(p[len("/api/tracks/"):]))
	case strings.HasPrefix(p, "/api/scan/"):
		s.scan(w, decode(p[len("/api/scan/"):]))
	case strings.HasPrefix(p, "/api/cover/"):
		s.cover(w, r, decode(p[len("/api/cover/"):]))
	case strings.HasPrefix(p, "/api/lyrics-delete/"):
		s.lyricsDelete(w, decode(p[len("/api/lyrics-delete/"):]))
	case strings.HasPrefix(p, "/api/lyrics-save/"):
		s.lyricsSave(w, decode(p[len("/api/lyrics-save/"):]))
	case strings.HasPrefix(p, "/api/lyrics/"):
		s.lyrics(w, r, decode(p[len("/api/lyrics/"):]))
	case strings.HasPrefix(p, "/api/save/"):
		s.save(w, p[len("/api/save/"):])
	case strings.HasPrefix(p, "/audio/"):
		s.audio(w, r, decode(p[len("/audio/"):]))
	default:
		if s.dev != nil {
			s.dev.ServeHTTP(w, r)
			return
		}
		s.static.ServeHTTP(w, r)
	}
}

func decode(seg string) string {
	b, err := base64.RawURLEncoding.DecodeString(seg)
	if err != nil {
		return ""
	}
	return string(b)
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(v)
}

func (s *Server) bootstrap(w http.ResponseWriter) {
	st := s.store.snapshot()
	writeJSON(w, map[string]any{
		"platform":   runtime.GOOS,
		"folders":    st.Folders,
		"folder":     st.Folder,
		"volume":     st.Volume,
		"mode":       st.Mode,
		"openedFile": s.takeOpenedFile(),
	})
}

func (s *Server) pickFolder(w http.ResponseWriter, r *http.Request) {
	// Android 没有桌面版的系统目录选择框（SAF 返回的是 content:// 树 URI，
	// 不是文件系统路径）。这里走 Android 自己的 SAF 目录选择器：选中的目录
	// 会被复制进应用私有目录，再把可被后端直接扫描的绝对路径返回给前端。
	if runtime.GOOS == "android" {
		path, err := pickAndroidFolder(r.Context())
		if err != nil {
			writeJSON(w, map[string]string{"path": "", "message": err.Error()})
			return
		}
		writeJSON(w, map[string]string{"path": path})
		return
	}
	// server 模式没有 GUI（app 为 nil）。
	if s.app == nil {
		writeJSON(w, map[string]string{"path": "", "message": "当前模式不支持选择文件夹"})
		return
	}
	path, err := s.app.Dialog.OpenFile().
		CanChooseFiles(false).
		CanChooseDirectories(true).
		SetTitle("选择音乐文件夹").
		PromptForSingleSelection()
	if err != nil || path == "" {
		writeJSON(w, map[string]string{"path": ""})
		return
	}
	writeJSON(w, map[string]string{"path": path})
}

func (s *Server) open(w http.ResponseWriter, path string) {
	type openResp struct {
		Folder  string   `json:"folder"`
		Folders []Folder `json:"folders"`
		Tracks  []Track  `json:"tracks"`
		Track   string   `json:"track"`
		Pos     float64  `json:"pos"`
		Empty   bool     `json:"empty,omitempty"`
		Message string   `json:"message,omitempty"`
	}

	if path == "" {
		s.store.setCurrent("")
		writeJSON(w, openResp{Folders: s.store.snapshot().Folders, Tracks: []Track{}})
		return
	}

	path = filepath.Clean(path)
	if info, err := os.Stat(path); err != nil || !info.IsDir() {
		st := s.store.remove(path)
		writeJSON(w, openResp{Folders: st.Folders, Tracks: []Track{}})
		return
	}

	tracks := scanFolder(path)
	if len(tracks) == 0 {
		// 没有音乐的空文件夹不进入历史（旧版本误加过的也清掉），也不改变当前目录：有可用的旧目录就退回去。
		s.store.remove(path)
		folder, fallbackTracks, track, pos := s.previousMusicFolder()
		writeJSON(w, openResp{
			Folder:  folder,
			Folders: s.store.snapshot().Folders,
			Tracks:  fallbackTracks,
			Track:   track,
			Pos:     pos,
			Empty:   true,
			Message: "该文件夹没有音乐文件",
		})
		return
	}

	s.store.touch(path)
	entry, _ := s.store.entry(path)
	writeJSON(w, openResp{
		Folder:  path,
		Folders: s.store.snapshot().Folders,
		Tracks:  tracks,
		Track:   entry.LastTrack,
		Pos:     entry.LastPos,
	})
}

// previousMusicFolder 找到当前目录或历史目录里最近一个仍然有音乐文件的文件夹。
func (s *Server) previousMusicFolder() (folder string, tracks []Track, track string, pos float64) {
	st := s.store.snapshot()
	candidates := make([]string, 0, len(st.Folders)+1)
	candidates = append(candidates, st.Folder)
	for _, f := range st.Folders {
		candidates = append(candidates, f.Path)
	}
	seen := map[string]bool{}
	for _, candidate := range candidates {
		if candidate == "" || seen[candidate] {
			continue
		}
		seen[candidate] = true
		found := scanFolder(candidate)
		if len(found) == 0 {
			continue
		}
		if candidate != st.Folder {
			s.store.setCurrent(candidate)
		}
		entry, _ := s.store.entry(candidate)
		return candidate, found, entry.LastTrack, entry.LastPos
	}
	return "", []Track{}, "", 0
}

func (s *Server) removeFolder(w http.ResponseWriter, path string) {
	st := s.store.remove(path)
	writeJSON(w, map[string]any{"folders": st.Folders, "folder": st.Folder})
}

func (s *Server) track(w http.ResponseWriter, path string) {
	if !s.store.allowed(path) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	writeJSON(w, readMeta(path))
}

// tracks 返回某个已打开文件夹里所有歌曲的歌名和歌手（标题栏歌曲列表用）。
func (s *Server) tracks(w http.ResponseWriter, folder string) {
	if folder == "" {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	if !s.knownFolder(folder) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	writeJSON(w, map[string]any{"tracks": readTrackInfos(scanFolder(folder))})
}

// knownFolder 限制只能扫描已打开过的文件夹。
func (s *Server) knownFolder(folder string) bool {
	if folder == "" {
		return false
	}
	_, ok := s.store.entry(filepath.Clean(folder))
	return ok
}

// scan 只返回文件夹里当前有哪些音频文件（不读标签），供随机播放切歌时重新扫描。
func (s *Server) scan(w http.ResponseWriter, folder string) {
	if !s.knownFolder(folder) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	tracks := scanFolder(folder)
	paths := make([]string, len(tracks))
	for i, t := range tracks {
		paths[i] = t.Path
	}
	writeJSON(w, map[string]any{"tracks": paths})
}

// cover 返回文件内嵌的封面图片；没有封面时 404。
func (s *Server) cover(w http.ResponseWriter, r *http.Request, path string) {
	if !s.store.allowed(path) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	f, err := os.Open(path)
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	md, err := tag.ReadFrom(f)
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	pic := md.Picture()
	if pic == nil || len(pic.Data) == 0 {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}

	contentType := pic.MIMEType
	if contentType == "" && pic.Ext != "" {
		contentType = mime.TypeByExtension("." + pic.Ext)
	}
	if contentType == "" {
		contentType = "image/jpeg"
	}
	// 文件换了封面要能立刻看到，所以不直接缓存，但用 ETag 省掉重复传输。
	etag := fmt.Sprintf(`W/"%x-%x"`, info.ModTime().UnixNano(), info.Size())
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "no-cache")
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Type", contentType)
	_, _ = w.Write(pic.Data)
}

// lyrics 按 歌手 + 歌名 到 LRCLIB 匹配歌词并落盘（内嵌歌词优先，其次同目录 .lrc）。
func (s *Server) lyrics(w http.ResponseWriter, r *http.Request, seg string) {
	var req struct {
		Path     string  `json:"path"`
		Duration float64 `json:"duration"`
	}
	if json.Unmarshal([]byte(seg), &req) != nil || req.Path == "" {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if !s.store.allowed(req.Path) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	writeJSON(w, matchLyrics(r.Context(), s.client, lrclibBase(), req.Path, req.Duration))
}

// lyricsDelete 删除同目录同名 .lrc 歌词文件。
func (s *Server) lyricsDelete(w http.ResponseWriter, path string) {
	if !s.store.allowed(path) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	writeJSON(w, map[string]bool{"ok": removeLRCFile(path) == nil})
}

// lyricsSave 保存用户手工调整后的时间轴，优先写内嵌歌词，失败时回退到 .lrc。
func (s *Server) lyricsSave(w http.ResponseWriter, seg string) {
	var req struct {
		Path string `json:"path"`
		Text string `json:"text"`
	}
	if json.Unmarshal([]byte(seg), &req) != nil || req.Path == "" ||
		strings.TrimSpace(req.Text) == "" || len(req.Text) > maxLyricSize {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if !s.store.allowed(req.Path) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	status, err := saveAdjustedLyrics(req.Path, req.Text)
	if err != nil {
		http.Error(w, "save failed", http.StatusInternalServerError)
		return
	}
	writeJSON(w, map[string]string{"status": status})
}

func (s *Server) save(w http.ResponseWriter, seg string) {
	b, err := base64.RawURLEncoding.DecodeString(seg)
	if err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	var req struct {
		Folder string  `json:"folder"`
		Track  string  `json:"track"`
		Pos    float64 `json:"pos"`
		Volume int     `json:"volume"`
		Mode   string  `json:"mode"`
	}
	if err := json.Unmarshal(b, &req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	s.store.update(req.Folder, req.Track, req.Pos, req.Volume, req.Mode)
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) audio(w http.ResponseWriter, r *http.Request, path string) {
	if !s.store.allowed(path) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	f, err := os.Open(path)
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	if t := mime.TypeByExtension(filepath.Ext(path)); t != "" {
		w.Header().Set("Content-Type", t)
	}
	http.ServeContent(w, r, filepath.Base(path), info.ModTime(), f)
}
