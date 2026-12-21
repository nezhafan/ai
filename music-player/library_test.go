package main

import (
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
	"unicode/utf16"
)

func writeFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}

// testFrame 是一个待写入测试标签的原始帧。
type testFrame struct {
	ID   string
	Body []byte
}

// buildID3v2 把若干帧拼成 ID3v2 标签（major 为 3 或 4）：10 字节头 + 帧，不带填充。
func buildID3v2(major byte, flags byte, frames []testFrame) []byte {
	var body []byte
	for _, f := range frames {
		head := make([]byte, 10)
		copy(head, f.ID)
		if major == 4 {
			n := len(f.Body)
			head[4], head[5], head[6], head[7] = byte(n>>21)&0x7f, byte(n>>14)&0x7f, byte(n>>7)&0x7f, byte(n)&0x7f
		} else {
			binary.BigEndian.PutUint32(head[4:], uint32(len(f.Body)))
		}
		body = append(body, append(head, f.Body...)...)
	}
	size := len(body)
	header := []byte{
		'I', 'D', '3', major, 0, flags,
		byte(size>>21) & 0x7f, byte(size>>14) & 0x7f, byte(size>>7) & 0x7f, byte(size) & 0x7f,
	}
	return append(header, body...)
}

// textFrame 是带 BOM 的 UTF-16 文本帧（编码字节 0x01）。
func textFrame(id, text string) testFrame {
	return testFrame{ID: id, Body: append([]byte{0x01, 0xff, 0xfe}, utf16LE(text)...)}
}

// testUSLT 是 UTF-8（编码字节 0x03）、语言 eng、内容描述符为空的歌词帧。
func testUSLT(text string) testFrame {
	body := append([]byte{0x03, 'e', 'n', 'g', 0x00}, text...)
	return testFrame{ID: "USLT", Body: body}
}

// apicFrame 是 ISO-8859-1 描述、类型为封面（0x03）的图片帧。
func apicFrame(mime string, data []byte) testFrame {
	body := append([]byte{0x00}, mime...)
	body = append(body, 0x00, 0x03, 0x00)
	return testFrame{ID: "APIC", Body: append(body, data...)}
}

// writeTaggedFile 写一个带最小 ID3v2.3 标签（UTF-16 的 TIT2 / TPE1）的假音频文件。
func writeTaggedFile(t *testing.T, path, title, artist string) {
	t.Helper()
	var frames []testFrame
	for _, f := range []struct{ id, text string }{{"TIT2", title}, {"TPE1", artist}} {
		if f.text != "" {
			frames = append(frames, textFrame(f.id, f.text))
		}
	}
	writeBytes(t, path, append(buildID3v2(3, 0, frames), fakeAudio...))
}

// fakeAudio 充当标签之后的音频数据：写入歌词后必须原样保留。
var fakeAudio = bytes.Repeat([]byte{0xff, 0xfb, 0x90, 0x00}, 64)

// writeBytes 把内容写成文件（目录不存在时先创建）。
func writeBytes(t *testing.T, path string, data []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}

func utf16LE(s string) []byte {
	codes := utf16.Encode([]rune(s))
	b := make([]byte, 0, len(codes)*2)
	for _, c := range codes {
		b = append(b, byte(c), byte(c>>8))
	}
	return b
}

func TestParseLyricsTimed(t *testing.T) {
	got := parseLyrics("[ti:测试]\n[ar:歌手]\n[00:12.50]第一句\n[00:15.00]第二句\n")
	want := []Line{{T: 12.5, Text: "第一句"}, {T: 15, Text: "第二句"}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("parseLyrics() = %+v, want %+v", got, want)
	}
}

func TestParseLyricsExpandsMultipleTimestamps(t *testing.T) {
	got := parseLyrics("[00:01.00][00:05.00]重复\n")
	want := []Line{{T: 1, Text: "重复"}, {T: 5, Text: "重复"}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("parseLyrics() = %+v, want %+v", got, want)
	}
}

func TestParseLyricsPlainTextKeepsOrder(t *testing.T) {
	got := parseLyrics("第一行\n\n第二行\n")
	want := []Line{{T: -1, Text: "第一行"}, {T: -1, Text: "第二行"}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("parseLyrics() = %+v, want %+v", got, want)
	}
}

func TestParseLyricsDropsUntimedLinesWhenTimedExist(t *testing.T) {
	got := parseLyrics("无时间轴\n[00:02.00]有时间轴\n")
	want := []Line{{T: 2, Text: "有时间轴"}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("parseLyrics() = %+v, want %+v", got, want)
	}
}

func TestScanFolderOnlyCollectsTopLevelAudioSorted(t *testing.T) {
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "b.mp3"), "x")
	writeFile(t, filepath.Join(root, "a.FLAC"), "x")
	writeFile(t, filepath.Join(root, "note.txt"), "x")
	writeFile(t, filepath.Join(root, "sub", "c.m4a"), "x")
	writeFile(t, filepath.Join(root, ".hidden", "d.mp3"), "x")

	got := scanFolder(root)
	want := []string{
		filepath.Join(root, "a.FLAC"),
		filepath.Join(root, "b.mp3"),
	}
	if len(got) != len(want) {
		t.Fatalf("scanFolder() returned %d tracks, want %d: %+v", len(got), len(want), got)
	}
	for i, w := range want {
		if got[i].Path != w {
			t.Fatalf("track %d = %q, want %q", i, got[i].Path, w)
		}
		if got[i].Name != filepath.Base(w) {
			t.Fatalf("track %d name = %q, want %q", i, got[i].Name, filepath.Base(w))
		}
	}
}

func TestScanFolderOnMissingDirReturnsEmpty(t *testing.T) {
	if got := scanFolder(filepath.Join(t.TempDir(), "nope")); len(got) != 0 {
		t.Fatalf("scanFolder() = %+v, want empty", got)
	}
}

func TestReadMetaFallsBackToLrcFile(t *testing.T) {
	dir := t.TempDir()
	song := filepath.Join(dir, "song.mp3")
	writeFile(t, song, "not really audio")
	writeFile(t, filepath.Join(dir, "song.lrc"), "[00:03.00]歌词\n")

	got := readMeta(song)
	if got.Title != "song" {
		t.Fatalf("Title = %q, want %q", got.Title, "song")
	}
	if got.LyricSource != "LRC 文件" {
		t.Fatalf("LyricSource = %q, want %q", got.LyricSource, "LRC 文件")
	}
	if len(got.Lines) != 1 || got.Lines[0].Text != "歌词" || got.Lines[0].T != 3 {
		t.Fatalf("Lines = %+v, want one line at 3s", got.Lines)
	}
}

func TestReadMetaPrefersNewerLrcOverOlderEmbeddedLyrics(t *testing.T) {
	dir := t.TempDir()
	song := filepath.Join(dir, "song.mp3")
	lrc := filepath.Join(dir, "song.lrc")
	writeBytes(t, song, append(buildID3v2(4, 0, []testFrame{
		textFrame("TIT2", "歌名"), testUSLT("[00:01.00]旧歌词"),
	}), fakeAudio...))
	writeFile(t, lrc, "[00:02.00]新歌词\n")
	old := time.Now().Add(-2 * time.Hour)
	if err := os.Chtimes(song, old, old); err != nil {
		t.Fatal(err)
	}

	got := readMeta(song)
	if got.LyricSource != "LRC 文件" {
		t.Fatalf("LyricSource = %q, want newer LRC file", got.LyricSource)
	}
	if len(got.Lines) != 1 || got.Lines[0].Text != "新歌词" || got.Lines[0].T != 2 {
		t.Fatalf("Lines = %+v, want newer LRC lyrics", got.Lines)
	}
}

func TestReadMetaWithoutLyrics(t *testing.T) {
	dir := t.TempDir()
	song := filepath.Join(dir, "song.mp3")
	writeFile(t, song, "not really audio")

	got := readMeta(song)
	if got.LyricSource != "暂无歌词" {
		t.Fatalf("LyricSource = %q, want %q", got.LyricSource, "暂无歌词")
	}
	if len(got.Lines) != 0 {
		t.Fatalf("Lines = %+v, want empty", got.Lines)
	}
}

func TestReadMetaUsesTagTitleAndArtist(t *testing.T) {
	dir := t.TempDir()
	song := filepath.Join(dir, "song.mp3")
	writeTaggedFile(t, song, "标题", "歌手")

	got := readMeta(song)
	if got.Title != "标题" || got.Artist != "歌手" {
		t.Fatalf("readMeta() = %+v, want 标题/歌手", got)
	}
	if got.LyricSource != "暂无歌词" {
		t.Fatalf("LyricSource = %q, want %q", got.LyricSource, "暂无歌词")
	}
}

func TestReadTrackInfosUsesTagsAndKeepsOrder(t *testing.T) {
	dir := t.TempDir()
	writeTaggedFile(t, filepath.Join(dir, "b.mp3"), "第二首", "歌手甲")
	writeTaggedFile(t, filepath.Join(dir, "a.mp3"), "第一首", "歌手乙")
	writeFile(t, filepath.Join(dir, "c.mp3"), "not really audio")

	got := readTrackInfos(scanFolder(dir))
	want := []TrackInfo{
		{Path: filepath.Join(dir, "a.mp3"), Name: "a.mp3", Title: "第一首", Artist: "歌手乙"},
		{Path: filepath.Join(dir, "b.mp3"), Name: "b.mp3", Title: "第二首", Artist: "歌手甲"},
		{Path: filepath.Join(dir, "c.mp3"), Name: "c.mp3", Title: "c", Artist: "无"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("readTrackInfos() = %+v, want %+v", got, want)
	}
}

func TestReadTrackInfosUsesFilenameArtistColumnWhenTagsMissing(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"陈一发儿 - 性空山.mp3", "陈一发儿 - 走马.mp3", "陈一发儿－不染.mp3"} {
		writeFile(t, filepath.Join(dir, name), "not really audio")
	}

	got := readTrackInfos(scanFolder(dir))
	want := map[string]TrackInfo{
		"陈一发儿 - 性空山.mp3": {Name: "陈一发儿 - 性空山.mp3", Title: "性空山", Artist: "陈一发儿"},
		"陈一发儿 - 走马.mp3":  {Name: "陈一发儿 - 走马.mp3", Title: "走马", Artist: "陈一发儿"},
		"陈一发儿－不染.mp3":    {Name: "陈一发儿－不染.mp3", Title: "不染", Artist: "陈一发儿"},
	}
	for _, ti := range got {
		w, ok := want[ti.Name]
		if !ok {
			t.Fatalf("unexpected track %q", ti.Name)
		}
		if ti.Title != w.Title || ti.Artist != w.Artist {
			t.Errorf("%s = title %q artist %q, want %q / %q", ti.Name, ti.Title, ti.Artist, w.Title, w.Artist)
		}
		if tags := readFileTags(ti.Path); tags.Title != "" || tags.Artist != "" {
			t.Errorf("%s: filename fallback must not write tags: %+v", ti.Name, tags)
		}
	}
}

func TestReadTrackInfosFindsArtistColumnOnRight(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"晴天 - 周杰伦.mp3", "七里香 - 周杰伦.mp3", "后来 - 刘若英.mp3"} {
		writeFile(t, filepath.Join(dir, name), "not really audio")
	}

	for _, ti := range readTrackInfos(scanFolder(dir)) {
		wantTitle := strings.TrimSuffix(strings.Split(ti.Name, " - ")[0], ".mp3")
		wantArtist := strings.TrimSuffix(strings.Split(ti.Name, " - ")[1], ".mp3")
		if ti.Title != wantTitle || ti.Artist != wantArtist {
			t.Errorf("%s = title %q artist %q, want %q / %q", ti.Name, ti.Title, ti.Artist, wantTitle, wantArtist)
		}
	}
}

func TestReadTrackInfosComparesRepeatedCountsOnBothSides(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"周杰伦 - 晴天.mp3", "周杰伦 - 七里香.mp3", "周杰伦 - 彩虹.mp3", "林俊杰 - 晴天.mp3"} {
		writeFile(t, filepath.Join(dir, name), "not really audio")
	}

	for _, ti := range readTrackInfos(scanFolder(dir)) {
		parts := strings.Split(strings.TrimSuffix(ti.Name, ".mp3"), " - ")
		if ti.Title != parts[1] || ti.Artist != parts[0] {
			t.Errorf("%s = title %q artist %q, want left to be the artist column", ti.Name, ti.Title, ti.Artist)
		}
	}
}

func TestReadTrackInfosDefaultsToTitleThenArtistWhenAllNamesUnique(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"晴天 - 周杰伦.mp3", "七里香 - 林俊杰.mp3"} {
		writeFile(t, filepath.Join(dir, name), "not really audio")
	}

	for _, ti := range readTrackInfos(scanFolder(dir)) {
		parts := strings.Split(strings.TrimSuffix(ti.Name, ".mp3"), " - ")
		if ti.Title != parts[0] || ti.Artist != parts[1] {
			t.Errorf("%s = title %q artist %q, want left title / right artist by default", ti.Name, ti.Title, ti.Artist)
		}
	}
}

func TestReadTrackInfosSinglePartFilenameUsesNoArtist(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, filepath.Join(dir, "起风了.mp3"), "not really audio")

	got := readTrackInfos(scanFolder(dir))
	if len(got) != 1 || got[0].Title != "起风了" || got[0].Artist != "无" {
		t.Fatalf("readTrackInfos() = %+v, want 起风了 / 无", got)
	}
}

func TestReadTrackInfosPrefersEmbeddedTagsOverFilenameParts(t *testing.T) {
	dir := t.TempDir()
	writeTaggedFile(t, filepath.Join(dir, "周杰伦 - 晴天.mp3"), "内嵌标题", "内嵌歌手")
	for _, name := range []string{"周杰伦 - 七里香.mp3", "周杰伦 - 彩虹.mp3"} {
		writeFile(t, filepath.Join(dir, name), "not really audio")
	}

	for _, ti := range readTrackInfos(scanFolder(dir)) {
		if ti.Name == "周杰伦 - 晴天.mp3" && (ti.Title != "内嵌标题" || ti.Artist != "内嵌歌手") {
			t.Fatalf("tagged track = %+v, want embedded title/artist", ti)
		}
	}
}

func TestReadMetaFallsBackToFilenameTitleAndArtist(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"陈一发儿 - 性空山.mp3", "陈一发儿 - 走马.mp3", "陈一发儿－不染.mp3"} {
		writeFile(t, filepath.Join(dir, name), "not really audio")
	}

	got := readMeta(filepath.Join(dir, "陈一发儿－不染.mp3"))
	if got.Title != "不染" || got.Artist != "陈一发儿" {
		t.Fatalf("readMeta() = title %q artist %q, want 不染 / 陈一发儿", got.Title, got.Artist)
	}
}

func TestReadTrackInfosOnEmptyList(t *testing.T) {
	if got := readTrackInfos(nil); len(got) != 0 {
		t.Fatalf("readTrackInfos(nil) = %+v, want empty", got)
	}
}
