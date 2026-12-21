package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"testing/fstest"
)

// newTestServer 返回一个 app 为 nil 的 Server（等同 server 模式），以及一个含两首"音频"的目录。
func newTestServer(t *testing.T) (*Server, string) {
	t.Helper()
	dir := t.TempDir()
	writeFile(t, filepath.Join(dir, "song.mp3"), "not really audio")
	writeFile(t, filepath.Join(dir, "song.lrc"), "[00:03.00]歌词\n")
	writeFile(t, filepath.Join(dir, "other.wav"), "RIFF....WAVEfmt ")

	dist := fstest.MapFS{"index.html": &fstest.MapFile{Data: []byte("<html>player</html>")}}
	srv := newServer(dist, newStoreAt(filepath.Join(t.TempDir(), "state.json")))
	return srv, dir
}

func seg(path string) string {
	return base64.RawURLEncoding.EncodeToString([]byte(path))
}

func get(t *testing.T, srv *Server, target string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, target, nil))
	return rec
}

func decodeJSON(t *testing.T, rec *httptest.ResponseRecorder, v any) {
	t.Helper()
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body: %s)", rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), v); err != nil {
		t.Fatalf("decode body %q: %v", rec.Body.String(), err)
	}
}

func TestBootstrapReturnsDefaults(t *testing.T) {
	srv, _ := newTestServer(t)

	var got struct {
		Platform string   `json:"platform"`
		Folders  []Folder `json:"folders"`
		Folder   string   `json:"folder"`
		Volume   int      `json:"volume"`
		Mode     string   `json:"mode"`
	}
	decodeJSON(t, get(t, srv, "/api/bootstrap"), &got)

	if got.Platform != runtime.GOOS {
		t.Errorf("platform = %q, want %q", got.Platform, runtime.GOOS)
	}
	if got.Volume != 68 || got.Mode != "order" || got.Folder != "" || len(got.Folders) != 0 {
		t.Errorf("bootstrap = %+v, want defaults", got)
	}
}

func TestBootstrapReturnsOpenedAudioFileOnce(t *testing.T) {
	srv, dir := newTestServer(t)
	path := filepath.Join(dir, "song.mp3")
	srv.queueOpenedFile(path)

	var got struct {
		OpenedFile string `json:"openedFile"`
	}
	decodeJSON(t, get(t, srv, "/api/bootstrap"), &got)
	if got.OpenedFile != path {
		t.Fatalf("openedFile = %q, want %q", got.OpenedFile, path)
	}
	decodeJSON(t, get(t, srv, "/api/bootstrap"), &got)
	if got.OpenedFile != "" {
		t.Fatalf("openedFile after take = %q, want empty", got.OpenedFile)
	}
}

func TestQueueOpenedFileIgnoresNonAudio(t *testing.T) {
	srv, dir := newTestServer(t)
	srv.queueOpenedFile(filepath.Join(dir, "song.lrc"))

	var got struct {
		OpenedFile string `json:"openedFile"`
	}
	decodeJSON(t, get(t, srv, "/api/bootstrap"), &got)
	if got.OpenedFile != "" {
		t.Fatalf("openedFile = %q, want empty", got.OpenedFile)
	}
}

func TestOpenFolderListsTracksAndRemembersFolder(t *testing.T) {
	srv, dir := newTestServer(t)

	var got struct {
		Folder  string   `json:"folder"`
		Folders []Folder `json:"folders"`
		Tracks  []Track  `json:"tracks"`
		Track   string   `json:"track"`
		Pos     float64  `json:"pos"`
	}
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &got)

	if got.Folder != filepath.Clean(dir) {
		t.Errorf("folder = %q, want %q", got.Folder, filepath.Clean(dir))
	}
	if len(got.Tracks) != 2 {
		t.Fatalf("tracks = %+v, want 2", got.Tracks)
	}
	if len(got.Folders) != 1 || got.Folders[0].Path != filepath.Clean(dir) {
		t.Errorf("folders = %+v, want the opened folder", got.Folders)
	}
	if got.Track != "" || got.Pos != 0 {
		t.Errorf("resume = %q/%v, want empty", got.Track, got.Pos)
	}
}

func TestOpenMissingFolderDropsItFromHistory(t *testing.T) {
	srv, dir := newTestServer(t)
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})

	missing := filepath.Join(dir, "gone")
	var got struct {
		Folder  string   `json:"folder"`
		Folders []Folder `json:"folders"`
		Tracks  []Track  `json:"tracks"`
	}
	decodeJSON(t, get(t, srv, "/api/open/"+seg(missing)), &got)

	if len(got.Tracks) != 0 {
		t.Errorf("tracks = %+v, want empty", got.Tracks)
	}
	for _, f := range got.Folders {
		if f.Path == filepath.Clean(missing) {
			t.Fatalf("folders still contain %q", f.Path)
		}
	}
}

func TestOpenEmptyPathClearsCurrentFolder(t *testing.T) {
	srv, dir := newTestServer(t)
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})

	var got struct {
		Folder  string  `json:"folder"`
		Tracks  []Track `json:"tracks"`
		Folders []Folder
	}
	decodeJSON(t, get(t, srv, "/api/open/"), &got)

	if got.Folder != "" || len(got.Tracks) != 0 {
		t.Fatalf("open(\"\") = %+v, want no folder and no tracks", got)
	}
	if got.Folders[0].Path != filepath.Clean(dir) {
		t.Errorf("history lost: %+v", got.Folders)
	}
}

func TestOpenFolderWithoutMusicIsRejectedAndNotRemembered(t *testing.T) {
	srv, _ := newTestServer(t)
	empty := t.TempDir()

	var got struct {
		Folder  string   `json:"folder"`
		Folders []Folder `json:"folders"`
		Tracks  []Track  `json:"tracks"`
		Empty   bool     `json:"empty"`
		Message string   `json:"message"`
	}
	decodeJSON(t, get(t, srv, "/api/open/"+seg(empty)), &got)

	if !got.Empty || got.Message == "" {
		t.Fatalf("open empty = %+v, want empty notice", got)
	}
	if got.Folder != "" || len(got.Tracks) != 0 {
		t.Fatalf("open empty = %+v, want no folder and no tracks", got)
	}
	if len(got.Folders) != 0 {
		t.Fatalf("folders = %+v, want empty folder not remembered", got.Folders)
	}
	if rec := get(t, srv, "/api/tracks/"+seg(empty)); rec.Code != http.StatusForbidden {
		t.Fatalf("tracks for empty folder = %d, want 403 (not remembered)", rec.Code)
	}
}

func TestOpenFolderWithoutMusicFallsBackToCurrentFolder(t *testing.T) {
	srv, dir := newTestServer(t)
	song := filepath.Join(dir, "song.mp3")
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})
	srv.store.update(filepath.Clean(dir), song, 12, 68, "order")

	empty := t.TempDir()
	var got struct {
		Folder  string   `json:"folder"`
		Folders []Folder `json:"folders"`
		Tracks  []Track  `json:"tracks"`
		Track   string   `json:"track"`
		Pos     float64  `json:"pos"`
		Empty   bool     `json:"empty"`
		Message string   `json:"message"`
	}
	decodeJSON(t, get(t, srv, "/api/open/"+seg(empty)), &got)

	if !got.Empty || got.Message == "" {
		t.Fatalf("open empty = %+v, want empty notice", got)
	}
	if got.Folder != filepath.Clean(dir) || len(got.Tracks) != 2 {
		t.Fatalf("open empty = %+v, want fallback to current folder", got)
	}
	if got.Track != song || got.Pos != 12 {
		t.Fatalf("fallback resume = %q/%v, want %q/12", got.Track, got.Pos, song)
	}
	if len(got.Folders) != 1 || got.Folders[0].Path != filepath.Clean(dir) {
		t.Fatalf("folders = %+v, want only the previous folder", got.Folders)
	}
}

func TestOpenFolderWithoutMusicFallsBackToHistoryFolder(t *testing.T) {
	srv, dir := newTestServer(t)
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})
	decodeJSON(t, get(t, srv, "/api/open/"), &struct{}{})

	empty := t.TempDir()
	var got struct {
		Folder  string   `json:"folder"`
		Folders []Folder `json:"folders"`
		Tracks  []Track  `json:"tracks"`
		Empty   bool     `json:"empty"`
		Message string   `json:"message"`
	}
	decodeJSON(t, get(t, srv, "/api/open/"+seg(empty)), &got)

	if !got.Empty || got.Message == "" {
		t.Fatalf("open empty = %+v, want empty notice", got)
	}
	if got.Folder != filepath.Clean(dir) || len(got.Tracks) != 2 {
		t.Fatalf("open empty = %+v, want fallback to previous history folder", got)
	}
	var boot struct {
		Folder string `json:"folder"`
	}
	decodeJSON(t, get(t, srv, "/api/bootstrap"), &boot)
	if boot.Folder != filepath.Clean(dir) {
		t.Fatalf("bootstrap folder = %q, want fallback folder", boot.Folder)
	}
}

func TestOpenFolderWithoutMusicRemovesStaleHistoryEntry(t *testing.T) {
	srv, dir := newTestServer(t)
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})
	empty := t.TempDir()
	srv.store.touch(empty) // 模拟旧版本误把空文件夹加入了历史

	var got struct {
		Folder  string   `json:"folder"`
		Folders []Folder `json:"folders"`
		Tracks  []Track  `json:"tracks"`
	}
	decodeJSON(t, get(t, srv, "/api/open/"+seg(empty)), &got)

	for _, f := range got.Folders {
		if f.Path == filepath.Clean(empty) {
			t.Fatalf("folders still contain empty folder: %+v", got.Folders)
		}
	}
	if got.Folder != filepath.Clean(dir) || len(got.Tracks) != 2 {
		t.Fatalf("open empty = %+v, want fallback to previous folder", got)
	}
}

func TestTrackReturnsLyricsForKnownFile(t *testing.T) {
	srv, dir := newTestServer(t)
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})

	var got Meta
	decodeJSON(t, get(t, srv, "/api/track/"+seg(filepath.Join(dir, "song.mp3"))), &got)

	if got.LyricSource != "LRC 文件" || len(got.Lines) != 1 {
		t.Fatalf("meta = %+v, want LRC lyrics", got)
	}
}

func TestTracksEndpointListsFolderSongs(t *testing.T) {
	srv, dir := newTestServer(t)
	writeTaggedFile(t, filepath.Join(dir, "tagged.mp3"), "标题", "歌手")
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})

	var got struct {
		Tracks []TrackInfo `json:"tracks"`
	}
	decodeJSON(t, get(t, srv, "/api/tracks/"+seg(dir)), &got)

	if len(got.Tracks) != 3 {
		t.Fatalf("tracks = %+v, want 3", got.Tracks)
	}
	// 与 scanFolder 的顺序一致：other.wav、song.mp3、tagged.mp3
	if got.Tracks[0].Title != "other" || got.Tracks[1].Title != "song" {
		t.Errorf("untagged tracks = %+v, want file names without extension", got.Tracks[:2])
	}
	if got.Tracks[2].Title != "标题" || got.Tracks[2].Artist != "歌手" || got.Tracks[2].Name != "tagged.mp3" {
		t.Errorf("tagged track = %+v, want 标题/歌手", got.Tracks[2])
	}
}

func TestTracksForbiddenForUnknownFolder(t *testing.T) {
	srv, dir := newTestServer(t)
	if rec := get(t, srv, "/api/tracks/"+seg(dir)); rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", rec.Code)
	}
	if rec := get(t, srv, "/api/tracks/"); rec.Code != http.StatusForbidden {
		t.Fatalf("empty folder status = %d, want 403", rec.Code)
	}
}

func TestTrackForbiddenOutsideKnownFolders(t *testing.T) {
	srv, dir := newTestServer(t)
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})

	outside := filepath.Join(t.TempDir(), "secret.mp3")
	writeFile(t, outside, "x")
	if rec := get(t, srv, "/api/track/"+seg(outside)); rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", rec.Code)
	}
}

func TestAudioServesKnownFileAndSupportsRange(t *testing.T) {
	srv, dir := newTestServer(t)
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})
	target := "/audio/" + seg(filepath.Join(dir, "other.wav"))

	full := get(t, srv, target)
	if full.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", full.Code)
	}
	if ct := full.Header().Get("Content-Type"); !strings.HasPrefix(ct, "audio/") {
		t.Errorf("Content-Type = %q, want audio/*", ct)
	}

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, target, nil)
	req.Header.Set("Range", "bytes=0-3")
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusPartialContent {
		t.Fatalf("range status = %d, want 206", rec.Code)
	}
	if got := rec.Body.String(); got != "RIFF" {
		t.Errorf("range body = %q, want %q", got, "RIFF")
	}
}

func TestAudioForbiddenOutsideKnownFolders(t *testing.T) {
	srv, _ := newTestServer(t)
	outside := filepath.Join(t.TempDir(), "secret.mp3")
	writeFile(t, outside, "x")

	if rec := get(t, srv, "/audio/"+seg(outside)); rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", rec.Code)
	}
}

func TestSaveViaPathSegmentUpdatesState(t *testing.T) {
	srv, dir := newTestServer(t)
	song := filepath.Join(dir, "song.mp3")
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})

	payload := `{"folder":` + jsonString(filepath.Clean(dir)) + `,"track":` + jsonString(song) +
		`,"pos":12,"volume":40,"mode":"one"}`
	var ok struct {
		OK bool `json:"ok"`
	}
	decodeJSON(t, get(t, srv, "/api/save/"+seg(payload)), &ok)
	if !ok.OK {
		t.Fatal("save did not report ok")
	}

	var boot struct {
		Folder string `json:"folder"`
		Volume int    `json:"volume"`
		Mode   string `json:"mode"`
	}
	decodeJSON(t, get(t, srv, "/api/bootstrap"), &boot)
	if boot.Folder != filepath.Clean(dir) || boot.Volume != 40 || boot.Mode != "one" {
		t.Fatalf("bootstrap after save = %+v", boot)
	}

	var opened struct {
		Track string  `json:"track"`
		Pos   float64 `json:"pos"`
	}
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &opened)
	if opened.Track != song || opened.Pos != 12 {
		t.Fatalf("resume after save = %q/%v, want %q/12", opened.Track, opened.Pos, song)
	}
}

func TestSaveRejectsBrokenPayload(t *testing.T) {
	srv, _ := newTestServer(t)
	if rec := get(t, srv, "/api/save/"+seg("not json")); rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", rec.Code)
	}
}

func TestRemoveFolderViaPathSegment(t *testing.T) {
	srv, dir := newTestServer(t)
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})

	var got struct {
		Folder  string   `json:"folder"`
		Folders []Folder `json:"folders"`
	}
	decodeJSON(t, get(t, srv, "/api/remove-folder/"+seg(dir)), &got)
	if len(got.Folders) != 0 || got.Folder != "" {
		t.Fatalf("after remove = %+v, want no folders", got)
	}
}

// server 模式（以及测试）下 app 为 nil，选择文件夹必须优雅返回而不是崩溃。
func TestPickFolderWithoutAppReturnsEmptyPath(t *testing.T) {
	srv, _ := newTestServer(t)

	var got struct {
		Path    string `json:"path"`
		Message string `json:"message"`
	}
	decodeJSON(t, get(t, srv, "/api/pick-folder"), &got)
	if got.Path != "" {
		t.Fatalf("path = %q, want empty", got.Path)
	}
	if got.Message == "" {
		t.Fatal("message is empty, want an explanation")
	}
}

func TestUnknownPathFallsThroughToStaticAssets(t *testing.T) {
	srv, _ := newTestServer(t)
	rec := get(t, srv, "/")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "player") {
		t.Fatalf("GET / = %d %q, want the embedded index.html", rec.Code, rec.Body.String())
	}
}

// Android 的 Wails 资源桥会把 / 改写成 /index.html 再交给 Go。
// 以前静态资源用 http.FileServerFS，它会对 /index.html 返回 301 到 ./，
// 而 Wails 的 Android 桥只接受 200，于是 WebView 显示「wails.localhost
// 的网页无法加载」。这里确认 /index.html 直接返回 200 的页面。
func TestIndexHTMLIsServedWithoutRedirect(t *testing.T) {
	srv, _ := newTestServer(t)
	rec := get(t, srv, "/index.html")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "player") {
		t.Fatalf("GET /index.html = %d %q, want the embedded index.html with 200", rec.Code, rec.Body.String())
	}
}

// wails3 dev 会设置 FRONTEND_DEVSERVER_URL：静态资源要转发给 vite，API 仍由本地处理。
func TestDevServerProxiesStaticButKeepsAPI(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("from dev server: " + r.URL.Path))
	}))
	defer upstream.Close()
	t.Setenv("FRONTEND_DEVSERVER_URL", upstream.URL)

	srv, _ := newTestServer(t)

	rec := get(t, srv, "/src/app.js")
	if rec.Code != http.StatusOK || rec.Body.String() != "from dev server: /src/app.js" {
		t.Fatalf("static = %d %q, want the dev server response", rec.Code, rec.Body.String())
	}

	var boot struct {
		Volume int `json:"volume"`
	}
	decodeJSON(t, get(t, srv, "/api/bootstrap"), &boot)
	if boot.Volume != 68 {
		t.Fatalf("bootstrap volume = %d, want 68 (API must stay local)", boot.Volume)
	}
}

func TestScanEndpointReturnsCurrentPaths(t *testing.T) {
	srv, dir := newTestServer(t)
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})

	var got struct {
		Tracks []string `json:"tracks"`
	}
	decodeJSON(t, get(t, srv, "/api/scan/"+seg(dir)), &got)

	want := []string{filepath.Join(dir, "other.wav"), filepath.Join(dir, "song.mp3")}
	if !reflect.DeepEqual(got.Tracks, want) {
		t.Fatalf("tracks = %v, want %v", got.Tracks, want)
	}

	// 切歌时重新扫描：新增加的歌要出现，被删掉的歌要消失。
	writeFile(t, filepath.Join(dir, "new.mp3"), "x")
	_ = os.Remove(filepath.Join(dir, "other.wav"))
	decodeJSON(t, get(t, srv, "/api/scan/"+seg(dir)), &got)
	want = []string{filepath.Join(dir, "new.mp3"), filepath.Join(dir, "song.mp3")}
	if !reflect.DeepEqual(got.Tracks, want) {
		t.Fatalf("tracks after change = %v, want %v", got.Tracks, want)
	}
}

func TestScanForbiddenForUnknownFolder(t *testing.T) {
	srv, dir := newTestServer(t)
	for _, target := range []string{"/api/scan/" + seg(dir), "/api/scan/"} {
		if rec := get(t, srv, target); rec.Code != http.StatusForbidden {
			t.Fatalf("%s status = %d, want 403", target, rec.Code)
		}
	}
}

func TestTrackMetaReportsCover(t *testing.T) {
	srv, dir := newTestServer(t)
	cover := []byte{0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46}
	withCover := filepath.Join(dir, "cover.mp3")
	without := filepath.Join(dir, "plain.mp3")
	writeBytes(t, withCover, append(buildID3v2(3, 0, []testFrame{
		textFrame("TIT2", "晴天"), apicFrame("image/jpeg", cover),
	}), fakeAudio...))
	writeTaggedFile(t, without, "晴天", "周杰伦")
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})

	var a, b Meta
	decodeJSON(t, get(t, srv, "/api/track/"+seg(withCover)), &a)
	decodeJSON(t, get(t, srv, "/api/track/"+seg(without)), &b)
	if !a.HasCover {
		t.Error("有封面的文件 HasCover = false")
	}
	if b.HasCover {
		t.Error("没有封面的文件 HasCover = true")
	}
}

func TestCoverEndpointServesEmbeddedPicture(t *testing.T) {
	srv, dir := newTestServer(t)
	cover := []byte{0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46}
	withCover := filepath.Join(dir, "cover.mp3")
	writeBytes(t, withCover, append(buildID3v2(3, 0, []testFrame{
		textFrame("TIT2", "晴天"), apicFrame("image/jpeg", cover),
	}), fakeAudio...))
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})

	rec := get(t, srv, "/api/cover/"+seg(withCover))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "image/jpeg" {
		t.Errorf("Content-Type = %q, want image/jpeg", ct)
	}
	if !bytes.Equal(rec.Body.Bytes(), cover) {
		t.Errorf("body = %v, want 原图", rec.Body.Bytes())
	}

	if rec := get(t, srv, "/api/cover/"+seg(filepath.Join(dir, "song.mp3"))); rec.Code != http.StatusNotFound {
		t.Errorf("没有封面的文件 status = %d, want 404", rec.Code)
	}
}

func TestCoverForbiddenOutsideKnownFolders(t *testing.T) {
	srv, _ := newTestServer(t)
	outside := filepath.Join(t.TempDir(), "secret.mp3")
	writeTaggedFile(t, outside, "x", "y")
	if rec := get(t, srv, "/api/cover/"+seg(outside)); rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", rec.Code)
	}
}

func TestLyricsEndpointMatchesAndEmbeds(t *testing.T) {
	srv, dir := newTestServer(t)
	song := filepath.Join(dir, "song.mp3")
	writeTaggedFile(t, song, "晴天", "周杰伦")
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})
	ts, _ := newFakeLRCLib(t, rec("晴天", "周杰伦", 269.0, testLyrics, "", false), nil)
	t.Setenv("MUSIC_PLAYER_LRCLIB_URL", ts.URL)

	payload := `{"path":` + jsonString(song) + `,"duration":269}`
	var got struct {
		Status string `json:"status"`
		Lines  []Line `json:"lines"`
	}
	decodeJSON(t, get(t, srv, "/api/lyrics/"+seg(payload)), &got)

	if got.Status != "embedded" || len(got.Lines) != 3 {
		t.Fatalf("lyrics = %+v, want embedded + 3 行", got)
	}
	if md := readTag(t, song); md.Lyrics() != testLyrics {
		t.Errorf("MP3 里的歌词 = %q", md.Lyrics())
	}
	if names := dirEntries(t, dir); len(names) != 3 {
		t.Errorf("目录内容 = %v, want song.mp3 / song.lrc(原有) / other.wav，不留临时文件", names)
	}
}

func TestLyricsSaveEndpointReplacesEmbeddedLyrics(t *testing.T) {
	srv, dir := newTestServer(t)
	song := filepath.Join(dir, "song.mp3")
	writeBytes(t, song, append(buildID3v2(4, 0, []testFrame{
		textFrame("TIT2", "歌名"), testUSLT("旧歌词"),
	}), fakeAudio...))
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})
	payload := `{"path":` + jsonString(song) + `,"text":"[00:01.20]新歌词"}`

	rec := get(t, srv, "/api/lyrics-save/"+seg(payload))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	if got := readTag(t, song).Lyrics(); got != "[00:01.20]新歌词" {
		t.Fatalf("lyrics = %q", got)
	}
}

func TestLyricsSaveEndpointFallsBackToLRC(t *testing.T) {
	srv, dir := newTestServer(t)
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})
	song := filepath.Join(dir, "other.wav")
	payload := `{"path":` + jsonString(song) + `,"text":"[00:02.40]调整后"}`

	if rec := get(t, srv, "/api/lyrics-save/"+seg(payload)); rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	got, err := os.ReadFile(filepath.Join(dir, "other.lrc"))
	if err != nil || string(got) != "[00:02.40]调整后" {
		t.Fatalf("lrc = %q, %v", got, err)
	}
}

func TestLyricsSaveEndpointRejectsOutsidePath(t *testing.T) {
	srv, dir := newTestServer(t)
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})
	outside := filepath.Join(t.TempDir(), "outside.mp3")
	payload := `{"path":` + jsonString(outside) + `,"text":"[00:01.00]x"}`
	if rec := get(t, srv, "/api/lyrics-save/"+seg(payload)); rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", rec.Code)
	}
}

func TestLyricsEndpointRejectsBadRequests(t *testing.T) {
	srv, dir := newTestServer(t)
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})

	if rec := get(t, srv, "/api/lyrics/"+seg("not json")); rec.Code != http.StatusBadRequest {
		t.Errorf("坏负载 status = %d, want 400", rec.Code)
	}
	outside := filepath.Join(t.TempDir(), "secret.mp3")
	writeTaggedFile(t, outside, "x", "y")
	if rec := get(t, srv, "/api/lyrics/"+seg(`{"path":`+jsonString(outside)+`,"duration":1}`)); rec.Code != http.StatusForbidden {
		t.Errorf("历史文件夹之外 status = %d, want 403", rec.Code)
	}
}

func TestLyricsDeleteEndpointRemovesLRC(t *testing.T) {
	srv, dir := newTestServer(t)
	song := filepath.Join(dir, "song.mp3")
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})

	var ok struct {
		OK bool `json:"ok"`
	}
	decodeJSON(t, get(t, srv, "/api/lyrics-delete/"+seg(song)), &ok)
	if !ok.OK {
		t.Fatal("删除已有的 .lrc 没有返回 ok")
	}
	if _, err := os.Stat(filepath.Join(dir, "song.lrc")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("song.lrc 仍然存在: %v", err)
	}
	decodeJSON(t, get(t, srv, "/api/lyrics-delete/"+seg(song)), &ok)
	if !ok.OK {
		t.Error("重复删除应返回 ok")
	}

	outside := filepath.Join(t.TempDir(), "secret.mp3")
	writeTaggedFile(t, outside, "x", "y")
	if rec := get(t, srv, "/api/lyrics-delete/"+seg(outside)); rec.Code != http.StatusForbidden {
		t.Errorf("历史文件夹之外 status = %d, want 403", rec.Code)
	}
}

func TestLyricsDeleteReportsFailure(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root 不受目录权限限制")
	}
	srv, dir := newTestServer(t)
	decodeJSON(t, get(t, srv, "/api/open/"+seg(dir)), &struct{}{})
	if err := os.Chmod(dir, 0o555); err != nil {
		t.Fatalf("chmod: %v", err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })

	var ok struct {
		OK bool `json:"ok"`
	}
	decodeJSON(t, get(t, srv, "/api/lyrics-delete/"+seg(filepath.Join(dir, "song.mp3"))), &ok)
	if ok.OK {
		t.Error("目录不可写时仍返回 ok")
	}
}

func jsonString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}
