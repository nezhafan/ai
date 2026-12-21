package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/dhowden/tag"
)

const testLyrics = "[00:01.00]第一行测试歌词\n[00:05.50]第二行测试歌词\n[00:09.00]第三行"

// newFakeLRCLib 起一个假的 LRCLIB：get 返回 getRecord（nil 表示 404），search 返回 searchRecords。
func newFakeLRCLib(t *testing.T, getRecord map[string]any, searchRecords []map[string]any) (*httptest.Server, *[]string) {
	t.Helper()
	var seen []string
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = append(seen, r.URL.RequestURI())
		if r.Header.Get("User-Agent") == "" {
			t.Errorf("LRCLIB 请求缺少 User-Agent")
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/get":
			if getRecord == nil {
				w.WriteHeader(http.StatusNotFound)
				_, _ = w.Write([]byte(`{"code":404,"name":"TrackNotFound"}`))
				return
			}
			_ = json.NewEncoder(w).Encode(getRecord)
		case "/api/search":
			_ = json.NewEncoder(w).Encode(searchRecords)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(ts.Close)
	return ts, &seen
}

func rec(track, artist string, duration float64, synced, plain string, instrumental bool) map[string]any {
	return map[string]any{
		"trackName": track, "artistName": artist, "duration": duration,
		"syncedLyrics": synced, "plainLyrics": plain, "instrumental": instrumental,
	}
}

func TestFetchLyricsUsesGetEndpoint(t *testing.T) {
	ts, seen := newFakeLRCLib(t, rec("晴天", "周杰伦", 269.0, testLyrics, "纯文本", false), nil)

	got, err := fetchLyrics(context.Background(), ts.Client(), ts.URL, "周杰伦", "晴天", 269.5)
	if err != nil {
		t.Fatalf("fetchLyrics() error = %v", err)
	}
	if got != testLyrics {
		t.Fatalf("fetchLyrics() = %q, want synced lyrics", got)
	}
	if len(*seen) != 1 || !strings.HasPrefix((*seen)[0], "/api/get?") {
		t.Fatalf("requests = %v, want a single /api/get", *seen)
	}
	q := (*seen)[0]
	for _, want := range []string{"artist_name=%E5%91%A8%E6%9D%B0%E4%BC%A6", "track_name=%E6%99%B4%E5%A4%A9", "duration=270"} {
		if !strings.Contains(q, want) {
			t.Errorf("query %q 缺少 %q", q, want)
		}
	}
}

func TestFetchLyricsFallsBackToSearchWithinTwoSeconds(t *testing.T) {
	// /api/get 没有精确结果时走 /api/search，并只接受时长相差 2 秒以内的记录。
	records := []map[string]any{
		rec("晴天", "周杰伦", 279.0, "[00:01.00]差 10 秒", "", false),
		rec("晴天", "周杰伦", 268.0, "", "", true), // 纯音乐
		rec("晴天", "周杰伦", 270.0, "", "纯文本歌词", false),
		rec("晴天", "周杰伦", 269.0, testLyrics, "纯文本歌词", false),
	}
	ts, seen := newFakeLRCLib(t, nil, records)

	got, err := fetchLyrics(context.Background(), ts.Client(), ts.URL, "周杰伦", "晴天", 268.0)
	if err != nil {
		t.Fatalf("fetchLyrics() error = %v", err)
	}
	if got != testLyrics {
		t.Fatalf("fetchLyrics() = %q, want 第一条时长合格的带时间轴歌词", got)
	}
	if len(*seen) != 2 || !strings.HasPrefix((*seen)[0], "/api/get?") || !strings.HasPrefix((*seen)[1], "/api/search?") {
		t.Fatalf("requests = %v, want get then search", *seen)
	}
	if q := (*seen)[1]; !strings.Contains(q, "track_name=%E6%99%B4%E5%A4%A9") || !strings.Contains(q, "artist_name=%E5%91%A8%E6%9D%B0%E4%BC%A6") {
		t.Errorf("search query = %q, want track_name + artist_name", q)
	}
}

func TestFetchLyricsFallsBackToTitleOnlySearch(t *testing.T) {
	var seen []string
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = append(seen, r.URL.RequestURI())
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/get":
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"code":404,"name":"TrackNotFound"}`))
		case "/api/search":
			if r.URL.Query().Get("artist_name") != "" {
				_, _ = w.Write([]byte(`[]`))
				return
			}
			_ = json.NewEncoder(w).Encode([]map[string]any{
				rec("晴天", "别人", 300.0, "[00:01.00]时长不对", "", false),
				rec("晴天", "周杰伦", 269.0, testLyrics, "", false),
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer ts.Close()

	got, err := fetchLyrics(context.Background(), ts.Client(), ts.URL, "周杰伦", "晴天", 269.0)
	if err != nil {
		t.Fatalf("fetchLyrics() error = %v", err)
	}
	if got != testLyrics {
		t.Fatalf("fetchLyrics() = %q, want title-only fallback lyrics", got)
	}
	if len(seen) != 3 {
		t.Fatalf("requests = %v, want get + artist search + title-only search", seen)
	}
	if !strings.Contains(seen[1], "artist_name=%E5%91%A8%E6%9D%B0%E4%BC%A6") {
		t.Errorf("artist search = %q, want artist_name", seen[1])
	}
	if strings.Contains(seen[2], "artist_name=") {
		t.Errorf("title-only search = %q, must not include artist_name", seen[2])
	}
}

func TestFetchLyricsAcceptsPlainLyricsWhenNoSynced(t *testing.T) {
	records := []map[string]any{
		rec("晴天", "周杰伦", 300.0, "[00:01.00]差太多", "", false),
		rec("晴天", "周杰伦", 270.0, "", "纯文本歌词", false),
	}
	ts, _ := newFakeLRCLib(t, nil, records)

	got, err := fetchLyrics(context.Background(), ts.Client(), ts.URL, "周杰伦", "晴天", 268.0)
	if err != nil || got != "纯文本歌词" {
		t.Fatalf("fetchLyrics() = %q, %v, want plain lyrics", got, err)
	}
}

func TestFetchLyricsRejectsDurationsOutsideTwoSeconds(t *testing.T) {
	records := []map[string]any{
		rec("晴天", "周杰伦", 270.5, "[00:01.00]差 2.5 秒", "", false),
		rec("晴天", "周杰伦", 265.0, "[00:01.00]差 3 秒", "", false),
	}
	ts, _ := newFakeLRCLib(t, nil, records)

	if _, err := fetchLyrics(context.Background(), ts.Client(), ts.URL, "周杰伦", "晴天", 268.0); !errors.Is(err, errNoLyrics) {
		t.Fatalf("fetchLyrics() error = %v, want errNoLyrics", err)
	}
}

func TestFetchLyricsAcceptsExactlyTwoSecondsApart(t *testing.T) {
	ts, _ := newFakeLRCLib(t, rec("晴天", "周杰伦", 270.0, testLyrics, "", false), nil)

	if _, err := fetchLyrics(context.Background(), ts.Client(), ts.URL, "周杰伦", "晴天", 268.0); err != nil {
		t.Fatalf("fetchLyrics() error = %v, want 时长正好差 2 秒也接受", err)
	}
}

func TestFetchLyricsPropagatesServerErrors(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusTooManyRequests)
	}))
	defer ts.Close()

	_, err := fetchLyrics(context.Background(), ts.Client(), ts.URL, "周杰伦", "晴天", 269.0)
	if err == nil || errors.Is(err, errNoLyrics) {
		t.Fatalf("fetchLyrics() error = %v, want 真实错误（不是「没找到」）", err)
	}
}

func TestFetchLyricsWithoutArtistUsesTitleOnlySearch(t *testing.T) {
	ts, seen := newFakeLRCLib(t, nil, []map[string]any{
		rec("晴天", "周杰伦", 269.0, testLyrics, "", false),
	})

	got, err := fetchLyrics(context.Background(), ts.Client(), ts.URL, "", "晴天", 269.0)
	if err != nil || got != testLyrics {
		t.Fatalf("fetchLyrics() = %q, %v, want title-only lyrics", got, err)
	}
	if len(*seen) != 1 || !strings.HasPrefix((*seen)[0], "/api/search?") {
		t.Fatalf("requests = %v, want a single title-only search", *seen)
	}
	if strings.Contains((*seen)[0], "artist_name=") {
		t.Errorf("search query = %q, must not include artist_name", (*seen)[0])
	}
}

func TestFetchLyricsNeedsTitle(t *testing.T) {
	ts, seen := newFakeLRCLib(t, nil, []map[string]any{
		rec("晴天", "周杰伦", 269.0, testLyrics, "", false),
	})

	if _, err := fetchLyrics(context.Background(), ts.Client(), ts.URL, "周杰伦", "", 269.0); !errors.Is(err, errNoLyrics) {
		t.Fatalf("fetchLyrics() error = %v, want errNoLyrics", err)
	}
	if len(*seen) != 0 {
		t.Fatalf("requests = %v, want 没有歌名时不联网", *seen)
	}
}

// readTag 用 dhowden/tag 读回文件，失败时直接终止测试。
func readTag(t *testing.T, path string) tag.Metadata {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}
	defer f.Close()
	md, err := tag.ReadFrom(f)
	if err != nil {
		t.Fatalf("read tags %s: %v", path, err)
	}
	return md
}

func dirEntries(t *testing.T, dir string) []string {
	t.Helper()
	ents, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("readdir: %v", err)
	}
	var names []string
	for _, e := range ents {
		names = append(names, e.Name())
	}
	return names
}

func TestWriteEmbeddedLyricsAddsUSLTToV23(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "song.mp3")
	priv := testFrame{ID: "PRIV", Body: []byte("owner\x00secret-payload")}
	writeBytes(t, path, append(buildID3v2(3, 0, []testFrame{
		textFrame("TIT2", "晴天"), textFrame("TPE1", "周杰伦"), textFrame("TALB", "叶惠美"), priv,
	}), fakeAudio...))
	if err := os.Chmod(path, 0o640); err != nil {
		t.Fatalf("chmod: %v", err)
	}

	if err := writeEmbeddedLyrics(path, testLyrics); err != nil {
		t.Fatalf("writeEmbeddedLyrics() error = %v", err)
	}

	md := readTag(t, path)
	if md.Lyrics() != testLyrics {
		t.Errorf("Lyrics() = %q, want %q", md.Lyrics(), testLyrics)
	}
	if md.Title() != "晴天" || md.Artist() != "周杰伦" || md.Album() != "叶惠美" {
		t.Errorf("标签被破坏: title=%q artist=%q album=%q", md.Title(), md.Artist(), md.Album())
	}
	data, _ := os.ReadFile(path)
	if !bytes.Contains(data, priv.Body) {
		t.Error("未知帧 PRIV 没有原样保留")
	}
	if !bytes.HasSuffix(data, fakeAudio) {
		t.Error("音频数据没有原样保留")
	}
	if info, _ := os.Stat(path); info.Mode().Perm() != 0o640 {
		t.Errorf("mode = %v, want 0640", info.Mode().Perm())
	}
	if names := dirEntries(t, dir); len(names) != 1 || names[0] != "song.mp3" {
		t.Errorf("目录内容 = %v, want 只剩 song.mp3（不留临时文件 / .bak）", names)
	}
}

func TestWriteEmbeddedLyricsKeepsV24FramesAndPicture(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "song.mp3")
	cover := []byte{0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01}
	writeBytes(t, path, append(buildID3v2(4, 0, []testFrame{
		textFrame("TIT2", "晴天"), textFrame("TPE1", "周杰伦"), apicFrame("image/jpeg", cover),
	}), fakeAudio...))

	if err := writeEmbeddedLyrics(path, testLyrics); err != nil {
		t.Fatalf("writeEmbeddedLyrics() error = %v", err)
	}

	md := readTag(t, path)
	if md.Lyrics() != testLyrics {
		t.Errorf("Lyrics() = %q, want %q", md.Lyrics(), testLyrics)
	}
	if md.Title() != "晴天" || md.Artist() != "周杰伦" {
		t.Errorf("标签被破坏: title=%q artist=%q", md.Title(), md.Artist())
	}
	pic := md.Picture()
	if pic == nil || !bytes.Equal(pic.Data, cover) || pic.MIMEType != "image/jpeg" {
		t.Errorf("封面被破坏: %v", pic)
	}
}

func TestWriteEmbeddedLyricsOnFileWithoutTag(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "song.mp3")
	writeBytes(t, path, fakeAudio)

	if err := writeEmbeddedLyrics(path, testLyrics); err != nil {
		t.Fatalf("writeEmbeddedLyrics() error = %v", err)
	}

	if md := readTag(t, path); md.Lyrics() != testLyrics {
		t.Errorf("Lyrics() = %q, want %q", md.Lyrics(), testLyrics)
	}
	data, _ := os.ReadFile(path)
	if !bytes.HasSuffix(data, fakeAudio) {
		t.Error("音频数据没有原样保留")
	}
}

func TestWriteEmbeddedLyricsRefusesWhenLyricsAlreadyExist(t *testing.T) {
	// 文件里已经有歌词时不覆盖：宁可回退到 .lrc，也不能把已有的歌词删掉。
	path := filepath.Join(t.TempDir(), "song.mp3")
	data := append(buildID3v2(3, 0, []testFrame{
		textFrame("TIT2", "晴天"), testUSLT("旧歌词"),
	}), fakeAudio...)
	writeBytes(t, path, data)

	if err := writeEmbeddedLyrics(path, testLyrics); err == nil {
		t.Fatal("writeEmbeddedLyrics() error = nil, want 拒绝覆盖已有歌词")
	}
	got, _ := os.ReadFile(path)
	if !bytes.Equal(got, data) {
		t.Error("文件被改动了")
	}
}

func TestWriteEmbeddedLyricsReplacesEmptyUSLT(t *testing.T) {
	cases := map[string][]byte{
		"只有描述符": {0x03, 'e', 'n', 'g', 0x00},
		"只有空白":  append([]byte{0x03, 'e', 'n', 'g', 0x00}, " \n"...),
	}
	for name, body := range cases {
		t.Run(name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "song.mp3")
			writeBytes(t, path, append(buildID3v2(3, 0, []testFrame{
				textFrame("TIT2", "晴天"), {ID: "USLT", Body: body},
			}), fakeAudio...))

			if err := writeEmbeddedLyrics(path, testLyrics); err != nil {
				t.Fatalf("writeEmbeddedLyrics() error = %v", err)
			}
			if md := readTag(t, path); md.Lyrics() != testLyrics {
				t.Errorf("Lyrics() = %q, want %q", md.Lyrics(), testLyrics)
			}
		})
	}
}

func TestReplaceEmbeddedLyricsReplacesExistingUSLT(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "song.mp3")
	cover := []byte{0xff, 0xd8, 0xff, 0xe0}
	writeBytes(t, path, append(buildID3v2(4, 0, []testFrame{
		textFrame("TIT2", "晴天"), textFrame("TPE1", "周杰伦"),
		testUSLT("旧歌词"), apicFrame("image/jpeg", cover),
	}), fakeAudio...))

	if err := replaceEmbeddedLyrics(path, testLyrics); err != nil {
		t.Fatalf("replaceEmbeddedLyrics() error = %v", err)
	}
	md := readTag(t, path)
	if md.Lyrics() != testLyrics {
		t.Fatalf("Lyrics() = %q, want replaced lyrics", md.Lyrics())
	}
	if md.Title() != "晴天" || md.Artist() != "周杰伦" {
		t.Fatalf("标签被破坏: title=%q artist=%q", md.Title(), md.Artist())
	}
	pic := md.Picture()
	if pic == nil || !bytes.Equal(pic.Data, cover) {
		t.Fatal("封面被破坏")
	}
}

func TestWriteEmbeddedLyricsRefusesUnsupportedFiles(t *testing.T) {
	v22 := []byte{'I', 'D', '3', 2, 0, 0, 0, 0, 0, 10, 'T', 'I', 'T', 0, 0, 0, 1, 0, 0}
	unsync := append(buildID3v2(3, 0x80, []testFrame{textFrame("TIT2", "晴天")}), fakeAudio...)

	cases := []struct {
		name string
		ext  string
		data []byte
	}{
		{"ID3v2.2 标签", ".mp3", append(v22, fakeAudio...)},
		{"整块反同步的标签", ".mp3", unsync},
		{"非 MP3 文件", ".flac", append(buildID3v2(3, 0, []testFrame{textFrame("TIT2", "晴天")}), fakeAudio...)},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "song"+c.ext)
			writeBytes(t, path, c.data)

			if err := writeEmbeddedLyrics(path, testLyrics); err == nil {
				t.Fatal("writeEmbeddedLyrics() error = nil, want 拒绝写入")
			}
			got, _ := os.ReadFile(path)
			if !bytes.Equal(got, c.data) {
				t.Error("文件被改动了")
			}
		})
	}
}

func TestWriteEmbeddedLyricsRefusesReadOnlyFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "song.mp3")
	data := append(buildID3v2(3, 0, []testFrame{textFrame("TIT2", "晴天")}), fakeAudio...)
	writeBytes(t, path, data)
	if err := os.Chmod(path, 0o444); err != nil {
		t.Fatalf("chmod: %v", err)
	}

	if err := writeEmbeddedLyrics(path, testLyrics); err == nil {
		t.Fatal("writeEmbeddedLyrics() error = nil, want 只读文件不写")
	}
	got, _ := os.ReadFile(path)
	if !bytes.Equal(got, data) {
		t.Error("只读文件被改动了")
	}
}

func TestWriteEmbeddedLyricsKeepsID3v1OnlyFileUntouched(t *testing.T) {
	// 只有 ID3v1 标签的文件：加一个只含歌词的 v2 标签会让歌名 / 歌手消失，所以必须拒绝。
	dir := t.TempDir()
	path := filepath.Join(dir, "song.mp3")
	v1 := make([]byte, 128)
	copy(v1, "TAG")
	copy(v1[3:33], "Title")
	copy(v1[33:63], "Artist")
	writeBytes(t, path, append(append([]byte{}, fakeAudio...), v1...))

	if err := writeEmbeddedLyrics(path, testLyrics); err == nil {
		t.Fatal("writeEmbeddedLyrics() error = nil, want 拒绝写入")
	}
	if md := readTag(t, path); md.Title() != "Title" || md.Artist() != "Artist" {
		t.Errorf("ID3v1 标签被破坏: %q / %q", md.Title(), md.Artist())
	}
}

func TestLRCPathUsesSameNameInSameFolder(t *testing.T) {
	cases := map[string]string{
		"/music/晴天.mp3":       "/music/晴天.lrc",
		"/music/live.b.flac":  "/music/live.b.lrc",
		"/music/noext":        "/music/noext.lrc",
		"/music/with.dot.mp3": "/music/with.dot.lrc",
		"/music/空格 in名.MP3":   "/music/空格 in名.lrc",
	}
	for in, want := range cases {
		if got := lrcPath(in); got != want {
			t.Errorf("lrcPath(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestMatchLyricsEmbedsWhenMP3IsWritable(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "song.mp3")
	writeTaggedFile(t, path, "晴天", "周杰伦")
	ts, _ := newFakeLRCLib(t, rec("晴天", "周杰伦", 269.0, testLyrics, "", false), nil)

	got := matchLyrics(context.Background(), ts.Client(), ts.URL, path, 269.0)

	if got.Status != "embedded" {
		t.Fatalf("status = %q, want embedded", got.Status)
	}
	if len(got.Lines) != 3 || got.Lines[1].T != 5.5 || got.Lines[2].Text != "第三行" {
		t.Errorf("lines = %+v, want 解析后的 3 行", got.Lines)
	}
	if md := readTag(t, path); md.Lyrics() != testLyrics {
		t.Errorf("MP3 里的歌词 = %q, want %q", md.Lyrics(), testLyrics)
	}
	if names := dirEntries(t, dir); len(names) != 1 {
		t.Errorf("目录内容 = %v, want 只有 song.mp3（不生成 .lrc / .bak）", names)
	}
}

func TestMatchLyricsFallsBackToLRCWhenMP3NotWritable(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "song.mp3")
	writeTaggedFile(t, path, "晴天", "周杰伦")
	before, _ := os.ReadFile(path)
	if err := os.Chmod(path, 0o444); err != nil {
		t.Fatalf("chmod: %v", err)
	}
	ts, _ := newFakeLRCLib(t, rec("晴天", "周杰伦", 269.0, testLyrics, "", false), nil)

	got := matchLyrics(context.Background(), ts.Client(), ts.URL, path, 269.0)

	if got.Status != "lrc" || len(got.Lines) != 3 {
		t.Fatalf("result = %+v, want lrc + 3 行", got)
	}
	lrc, err := os.ReadFile(filepath.Join(dir, "song.lrc"))
	if err != nil || string(lrc) != testLyrics {
		t.Fatalf("song.lrc = %q, %v, want 歌词原文", lrc, err)
	}
	after, _ := os.ReadFile(path)
	if !bytes.Equal(before, after) {
		t.Error("只读 MP3 被改动了")
	}
}

// writeFLAC 写一个最小的真 FLAC：STREAMINFO 块 + 带 TITLE / ARTIST 的 Vorbis 注释块。
func writeFLAC(t *testing.T, path, title, artist string) {
	t.Helper()
	block := func(last bool, typ byte, body []byte) []byte {
		head := []byte{typ, byte(len(body) >> 16), byte(len(body) >> 8), byte(len(body))}
		if last {
			head[0] |= 0x80
		}
		return append(head, body...)
	}
	comment := func(s string) []byte {
		b := make([]byte, 4)
		binary.LittleEndian.PutUint32(b, uint32(len(s)))
		return append(b, s...)
	}
	var vorbis []byte
	vorbis = append(vorbis, comment("music-player-test")...)
	count := make([]byte, 4)
	binary.LittleEndian.PutUint32(count, 2)
	vorbis = append(vorbis, count...)
	vorbis = append(vorbis, comment("TITLE="+title)...)
	vorbis = append(vorbis, comment("ARTIST="+artist)...)

	data := []byte("fLaC")
	data = append(data, block(false, 0, make([]byte, 34))...)
	data = append(data, block(true, 4, vorbis)...)
	data = append(data, fakeAudio...)
	writeBytes(t, path, data)
}

func TestMatchLyricsFallsBackToLRCForNonMP3(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "song.flac")
	writeFLAC(t, path, "晴天", "周杰伦")
	before, _ := os.ReadFile(path)
	ts, _ := newFakeLRCLib(t, rec("晴天", "周杰伦", 269.0, testLyrics, "", false), nil)

	got := matchLyrics(context.Background(), ts.Client(), ts.URL, path, 269.0)

	if got.Status != "lrc" || len(got.Lines) != 3 {
		t.Fatalf("result = %+v, want lrc + 3 行", got)
	}
	lrc, err := os.ReadFile(filepath.Join(dir, "song.lrc"))
	if err != nil || string(lrc) != testLyrics {
		t.Fatalf("song.lrc = %q, %v, want 歌词原文", lrc, err)
	}
	after, _ := os.ReadFile(path)
	if !bytes.Equal(before, after) {
		t.Error("FLAC 文件被改动了")
	}
}

func TestMatchLyricsKeepsInMemoryWhenNothingIsWritable(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root 不受目录权限限制")
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "song.mp3")
	writeTaggedFile(t, path, "晴天", "周杰伦")
	if err := os.Chmod(dir, 0o555); err != nil {
		t.Fatalf("chmod: %v", err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })
	ts, _ := newFakeLRCLib(t, rec("晴天", "周杰伦", 269.0, testLyrics, "", false), nil)

	got := matchLyrics(context.Background(), ts.Client(), ts.URL, path, 269.0)

	if got.Status != "memory" || len(got.Lines) != 3 {
		t.Fatalf("result = %+v, want memory + 3 行", got)
	}
	if names := dirEntries(t, dir); len(names) != 1 {
		t.Errorf("目录内容 = %v, want 没有新增文件", names)
	}
}

func TestMatchLyricsReturnsNoneWhenLookupFails(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "song.mp3")
	writeTaggedFile(t, path, "晴天", "周杰伦")
	before, _ := os.ReadFile(path)
	ts, _ := newFakeLRCLib(t, nil, nil)

	got := matchLyrics(context.Background(), ts.Client(), ts.URL, path, 269.0)

	if got.Status != "none" || len(got.Lines) != 0 {
		t.Fatalf("result = %+v, want none", got)
	}
	after, _ := os.ReadFile(path)
	if !bytes.Equal(before, after) || len(dirEntries(t, dir)) != 1 {
		t.Error("没匹配到歌词时不应写任何文件")
	}
}

func TestMatchLyricsUsesTagTitleAndArtist(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "song.mp3")
	writeTaggedFile(t, path, "晴天", "周杰伦")
	ts, seen := newFakeLRCLib(t, rec("晴天", "周杰伦", 269.0, testLyrics, "", false), nil)

	matchLyrics(context.Background(), ts.Client(), ts.URL, path, 269.0)

	if len(*seen) == 0 || !strings.Contains((*seen)[0], "artist_name=%E5%91%A8%E6%9D%B0%E4%BC%A6") || !strings.Contains((*seen)[0], "track_name=%E6%99%B4%E5%A4%A9") {
		t.Fatalf("requests = %v, want 按标签里的歌手 + 歌名查找", *seen)
	}
}

func TestRemoveLRCFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "song.mp3")
	writeTaggedFile(t, path, "晴天", "周杰伦")
	lrc := filepath.Join(dir, "song.lrc")
	writeFile(t, lrc, testLyrics)

	if err := removeLRCFile(path); err != nil {
		t.Fatalf("removeLRCFile() error = %v", err)
	}
	if _, err := os.Stat(lrc); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("song.lrc 仍然存在: %v", err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Errorf("MP3 不应被删除: %v", err)
	}
	if err := removeLRCFile(path); err != nil {
		t.Errorf("重复删除不存在的 .lrc 应无错: %v", err)
	}
}

// 写回时不能留下半个文件：verify 失败时原文件必须保持不变，临时文件要清掉。
func TestReplaceFileKeepsOriginalWhenVerifyFails(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "song.mp3")
	writeFile(t, path, "original")

	err := replaceFile(path, []byte("replacement"), 0o644, func(string) error { return errors.New("verify failed") })
	if err == nil {
		t.Fatal("replaceFile() error = nil, want verify 的错误")
	}
	if got, _ := os.ReadFile(path); string(got) != "original" {
		t.Errorf("原文件 = %q, want original", got)
	}
	if names := dirEntries(t, dir); len(names) != 1 {
		t.Errorf("目录内容 = %v, want 临时文件已清理", names)
	}
}

func TestID3v2SizeHelpersRoundTrip(t *testing.T) {
	// v2.4 的帧大小是同步安全整数；解码后必须能还原。
	for _, n := range []int{0, 1, 127, 128, 255, 256, 1 << 20, (1 << 28) - 1} {
		b := make([]byte, 4)
		b[0], b[1], b[2], b[3] = byte(n>>21)&0x7f, byte(n>>14)&0x7f, byte(n>>7)&0x7f, byte(n)&0x7f
		if got := syncsafe(b); got != n {
			t.Errorf("syncsafe(%v) = %d, want %d", b, got, n)
		}
	}
	if got := binary.BigEndian.Uint32([]byte{0, 0, 1, 0}); got != 256 {
		t.Fatalf("sanity: %d", got)
	}
}
