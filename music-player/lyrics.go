package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"unicode"

	"github.com/dhowden/tag"
)

const (
	defaultLRCLibURL = "https://lrclib.net"
	lyricUserAgent   = "music-player/0.1 (local music player; LRCLIB lyrics lookup)"
	// maxDurationDelta：只接受时长相差 2 秒以内的结果。
	maxDurationDelta = 2.0
	// maxLyricSize：LRCLIB 返回的歌词文本上限，防止异常响应撑爆内存。
	maxLyricSize = 1 << 20
)

var errNoLyrics = errors.New("no lyrics found")

// lrclibBase 返回歌词来源地址；MUSIC_PLAYER_LRCLIB_URL 可以换成别的（测试用）。
func lrclibBase() string {
	if v := strings.TrimRight(strings.TrimSpace(os.Getenv("MUSIC_PLAYER_LRCLIB_URL")), "/"); v != "" {
		return v
	}
	return defaultLRCLibURL
}

type lrclibRecord struct {
	TrackName    string  `json:"trackName"`
	ArtistName   string  `json:"artistName"`
	Duration     float64 `json:"duration"`
	Instrumental bool    `json:"instrumental"`
	PlainLyrics  string  `json:"plainLyrics"`
	SyncedLyrics string  `json:"syncedLyrics"`
}

// fetchLyrics 优先按 歌手 + 歌名 到 LRCLIB 查找歌词，没有结果时再用单歌名查找。
// 所有结果都只接受时长相差 2 秒以内的记录。
func fetchLyrics(ctx context.Context, client *http.Client, base, artist, title string, duration float64) (string, error) {
	if title == "" {
		return "", errNoLyrics
	}

	if artist != "" {
		if duration > 0 {
			rec, err := lrclibGet(ctx, client, base, artist, title, duration)
			if err == nil {
				if text := pickLyrics(rec); text != "" {
					return text, nil
				}
			} else if !errors.Is(err, errNoLyrics) {
				return "", err
			}
		}

		recs, err := lrclibSearch(ctx, client, base, artist, title)
		if err != nil {
			return "", err
		}
		if text := pickSearchLyrics(recs, duration); text != "" {
			return text, nil
		}
	}

	recs, err := lrclibSearch(ctx, client, base, "", title)
	if err != nil {
		return "", err
	}
	if text := pickSearchLyrics(recs, duration); text != "" {
		return text, nil
	}
	return "", errNoLyrics
}

// pickSearchLyrics 从搜索结果中返回第一条时长合格的歌词，带时间轴的版本优先。
func pickSearchLyrics(recs []lrclibRecord, duration float64) string {
	// 时长合格的结果里，先找带时间轴的，再退回纯文本。
	for _, synced := range []bool{true, false} {
		for _, rec := range recs {
			if !withinDuration(rec.Duration, duration) || rec.Instrumental {
				continue
			}
			text := strings.TrimSpace(rec.SyncedLyrics)
			if !synced {
				text = strings.TrimSpace(rec.PlainLyrics)
			}
			if text != "" {
				return normalizeNewlines(text)
			}
		}
	}
	return ""
}

// withinDuration 判断记录时长与本地时长相差是否在 2 秒以内；本地时长未知（<=0）时不做筛选。
func withinDuration(got, want float64) bool {
	if want <= 0 {
		return true
	}
	if got <= 0 {
		return false
	}
	return math.Abs(got-want) <= maxDurationDelta
}

// pickLyrics 优先带时间轴的歌词，其次纯文本；纯音乐和空歌词返回空串。
func pickLyrics(rec lrclibRecord) string {
	if rec.Instrumental {
		return ""
	}
	if s := strings.TrimSpace(rec.SyncedLyrics); s != "" {
		return normalizeNewlines(s)
	}
	if s := strings.TrimSpace(rec.PlainLyrics); s != "" {
		return normalizeNewlines(s)
	}
	return ""
}

func normalizeNewlines(s string) string {
	return strings.ReplaceAll(s, "\r\n", "\n")
}

func lrclibGet(ctx context.Context, client *http.Client, base, artist, title string, duration float64) (lrclibRecord, error) {
	q := url.Values{}
	q.Set("artist_name", artist)
	q.Set("track_name", title)
	q.Set("duration", strconv.FormatFloat(math.Round(duration), 'f', 0, 64))

	var rec lrclibRecord
	status, err := lrclibRequest(ctx, client, base+"/api/get?"+q.Encode(), &rec)
	if err != nil {
		return rec, err
	}
	switch status {
	case http.StatusOK:
		return rec, nil
	case http.StatusNotFound:
		return rec, errNoLyrics
	default:
		return rec, fmt.Errorf("lrclib get: unexpected status %d", status)
	}
}

func lrclibSearch(ctx context.Context, client *http.Client, base, artist, title string) ([]lrclibRecord, error) {
	q := url.Values{}
	q.Set("track_name", title)
	if artist != "" {
		q.Set("artist_name", artist)
	}

	var recs []lrclibRecord
	status, err := lrclibRequest(ctx, client, base+"/api/search?"+q.Encode(), &recs)
	if err != nil {
		return nil, err
	}
	if status != http.StatusOK {
		return nil, fmt.Errorf("lrclib search: unexpected status %d", status)
	}
	return recs, nil
}

func lrclibRequest(ctx context.Context, client *http.Client, target string, out any) (int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return 0, err
	}
	req.Header.Set("User-Agent", lyricUserAgent)
	req.Header.Set("Accept", "application/json")

	resp, err := client.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxLyricSize))
	if err != nil {
		return resp.StatusCode, err
	}
	if resp.StatusCode != http.StatusOK {
		return resp.StatusCode, nil
	}
	if err := json.Unmarshal(body, out); err != nil {
		return resp.StatusCode, fmt.Errorf("lrclib: bad response: %w", err)
	}
	return resp.StatusCode, nil
}

/* ---------- 写入 ---------- */

// lyricResult 是匹配歌词的结果。status 取值：
//
//	embedded 歌词已写进 MP3 的内嵌歌词
//	lrc      MP3 写不进去，歌词存到了同目录同名 .lrc
//	memory   两处都写不了，只在内存里显示
//	none     没有匹配到歌词
type lyricResult struct {
	Status string `json:"status"`
	Lines  []Line `json:"lines"`
}

// matchLyrics 查找歌词并落盘：能写进 MP3 就写内嵌歌词，写不进就写同目录 .lrc，都写不进只显示。
// 匹配不到或写文件失败时静默返回，不产生任何提示。
func matchLyrics(ctx context.Context, client *http.Client, base, path string, duration float64) lyricResult {
	empty := lyricResult{Status: "none", Lines: []Line{}}

	meta := readMeta(path)
	text, err := fetchLyrics(ctx, client, base, meta.Artist, meta.Title, duration)
	if err != nil || text == "" {
		return empty
	}

	if err := writeEmbeddedLyrics(path, text); err == nil {
		return lyricResult{Status: "embedded", Lines: parseLyrics(text)}
	}
	if err := writeLRCFile(path, text); err == nil {
		return lyricResult{Status: "lrc", Lines: parseLyrics(text)}
	}
	return lyricResult{Status: "memory", Lines: parseLyrics(text)}
}

// lrcPath 返回同目录下同名 .lrc 的路径。
func lrcPath(path string) string {
	return strings.TrimSuffix(path, filepath.Ext(path)) + ".lrc"
}

func writeLRCFile(path, text string) error {
	target := lrcPath(path)
	mode := os.FileMode(0o644)
	if info, err := os.Stat(target); err == nil {
		mode = info.Mode().Perm()
	}
	return replaceFile(target, []byte(text), mode, nil)
}

func removeLRCFile(path string) error {
	if err := os.Remove(lrcPath(path)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// replaceFile 原子地替换 path：先写同目录的临时文件，verify 通过后再改名覆盖。
// 任何一步失败都不会动原文件，临时文件会被清掉。
func replaceFile(path string, data []byte, mode os.FileMode, verify func(tmp string) error) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+".tmp-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	drop := func() { _ = os.Remove(name) }

	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		drop()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		drop()
		return err
	}
	if err := tmp.Close(); err != nil {
		drop()
		return err
	}
	if err := os.Chmod(name, mode); err != nil {
		drop()
		return err
	}
	if verify != nil {
		if err := verify(name); err != nil {
			drop()
			return err
		}
	}
	if err := os.Rename(name, path); err != nil {
		drop()
		return err
	}
	return nil
}

// metaSnapshot 是写回前后的标签快照，用来确认只多了歌词、别的标签一个没坏。
type metaSnapshot struct {
	Title, Artist, Album, Genre, Comment, Lyrics string
	Year                                         int
	PictureMIME                                  string
	Picture                                      []byte
}

func snapshotMeta(path string) (metaSnapshot, error) {
	var snap metaSnapshot
	f, err := os.Open(path)
	if err != nil {
		return snap, err
	}
	defer f.Close()

	md, err := tag.ReadFrom(f)
	if errors.Is(err, tag.ErrNoTagsFound) {
		return snap, nil // 没有任何标签：所有字段都是空
	}
	if err != nil {
		return snap, err
	}
	snap.Title, snap.Artist, snap.Album = md.Title(), md.Artist(), md.Album()
	snap.Year, snap.Genre, snap.Comment, snap.Lyrics = md.Year(), md.Genre(), md.Comment(), md.Lyrics()
	if pic := md.Picture(); pic != nil {
		snap.PictureMIME, snap.Picture = pic.MIMEType, pic.Data
	}
	return snap, nil
}

// sameTags 判断除歌词以外的所有标签是否完全一致。
func (s metaSnapshot) sameTags(o metaSnapshot) bool {
	return s.Title == o.Title && s.Artist == o.Artist && s.Album == o.Album &&
		s.Year == o.Year && s.Genre == o.Genre && s.Comment == o.Comment &&
		s.PictureMIME == o.PictureMIME && bytes.Equal(s.Picture, o.Picture)
}

func writable(path string) bool {
	f, err := os.OpenFile(path, os.O_WRONLY, 0)
	if err != nil {
		return false
	}
	_ = f.Close()
	return true
}

// writeEmbeddedLyrics 把歌词写进 MP3 的 ID3v2 USLT 帧，并保留已有歌词。
func writeEmbeddedLyrics(path, text string) error {
	return writeEmbeddedLyricsMode(path, text, false)
}

// replaceEmbeddedLyrics 写入用户主动调整后的歌词，允许替换已有的 USLT。
func replaceEmbeddedLyrics(path, text string) error {
	return writeEmbeddedLyricsMode(path, text, true)
}

// writeEmbeddedLyricsMode 把歌词写进 MP3 的 ID3v2 USLT 帧。
// 原有标签和音频数据原样保留；临时文件写完后先读回校验，校验不过就不动原文件。
// 只读文件、非 MP3、标签结构不认识（v2.2、整块反同步等）时返回错误，由调用方回退到 .lrc。
func writeEmbeddedLyricsMode(path, text string, replace bool) error {
	if strings.ToLower(filepath.Ext(path)) != ".mp3" {
		return errors.New("not an mp3")
	}
	if text == "" {
		return errors.New("empty lyrics")
	}
	if strings.ContainsRune(text, 0) {
		return errors.New("lyrics contain NUL")
	}
	if !writable(path) {
		return errors.New("file is not writable")
	}

	before, err := snapshotMeta(path)
	if err != nil {
		return err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	out, err := rebuildID3(data, text, replace)
	if err != nil {
		return err
	}

	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	return replaceFile(path, out, info.Mode().Perm(), func(tmp string) error {
		after, err := snapshotMeta(tmp)
		if err != nil {
			return err
		}
		if after.Lyrics != text {
			return errors.New("verify: lyrics mismatch")
		}
		if !before.sameTags(after) {
			return errors.New("verify: other tags changed")
		}
		return nil
	})
}

// saveAdjustedLyrics 优先写内嵌歌词，失败时回退到同目录同名 .lrc。
func saveAdjustedLyrics(path, text string) (string, error) {
	if err := replaceEmbeddedLyrics(path, text); err == nil {
		return "embedded", nil
	}
	if err := writeLRCFile(path, text); err == nil {
		return "lrc", nil
	}
	return "", errors.New("save lyrics failed")
}

const id3HeaderLen = 10

// syncsafe 解码 ID3v2 的同步安全整数（每字节只用低 7 位）。
func syncsafe(b []byte) int {
	return int(b[0]&0x7f)<<21 | int(b[1]&0x7f)<<14 | int(b[2]&0x7f)<<7 | int(b[3]&0x7f)
}

func putSyncsafe(b []byte, n int) {
	b[0], b[1], b[2], b[3] = byte(n>>21)&0x7f, byte(n>>14)&0x7f, byte(n>>7)&0x7f, byte(n)&0x7f
}

// rebuildID3 在 data 的 ID3v2 标签里写入一个 USLT 歌词帧，返回新的文件内容。
// 没有标签时新建一个 v2.3 标签；除了替换模式下的 USLT 和空白 USLT，已有帧逐字节保留。
func rebuildID3(data []byte, lyrics string, replace bool) ([]byte, error) {
	major, minor, flags := byte(3), byte(0), byte(0)
	var body, audio []byte
	audio = data

	if len(data) >= id3HeaderLen && string(data[:3]) == "ID3" {
		major, minor, flags = data[3], data[4], data[5]
		if major != 3 && major != 4 {
			return nil, fmt.Errorf("unsupported ID3v2.%d tag", major)
		}
		if flags&0x80 != 0 || flags&0x10 != 0 {
			return nil, errors.New("unsupported ID3v2 header flags")
		}
		size := syncsafe(data[6:10])
		if id3HeaderLen+size > len(data) {
			return nil, errors.New("truncated ID3v2 tag")
		}
		body = data[id3HeaderLen : id3HeaderLen+size]
		audio = data[id3HeaderLen+size:]
	}

	offset := 0
	var ext []byte
	if flags&0x40 != 0 { // 扩展头：整体保留
		if len(body) < 4 {
			return nil, errors.New("truncated ID3v2 extended header")
		}
		n := syncsafe(body[:4])
		if major == 3 {
			n = int(binary.BigEndian.Uint32(body[:4])) + 4
		}
		if n < 4 || n > len(body) {
			return nil, errors.New("bad ID3v2 extended header")
		}
		ext, offset = body[:n], n
	}

	var kept []byte
	dropped := 0
	for offset+id3HeaderLen <= len(body) {
		id := body[offset : offset+4]
		if id[0] == 0 { // 填充
			break
		}
		size := int(binary.BigEndian.Uint32(body[offset+4 : offset+8]))
		if major == 4 {
			size = syncsafe(body[offset+4 : offset+8])
		}
		end := offset + id3HeaderLen + size
		if size < 0 || end > len(body) {
			return nil, errors.New("bad ID3v2 frame")
		}
		frame := body[offset:end]
		if string(id) == "USLT" && (replace || usltEmpty(frame[id3HeaderLen:])) {
			dropped += len(frame)
		} else {
			kept = append(kept, frame...)
		}
		offset = end
	}
	padding := body[offset:]

	frame := usltFrame(lyrics, major)
	// 新帧比丢掉的大时，先从填充里扣；填充不够就不补，标签允许没有填充。
	if grown := len(frame) - dropped; grown > 0 {
		if len(padding) >= grown {
			padding = padding[:len(padding)-grown]
		} else {
			padding = nil
		}
	}

	out := make([]byte, 0, id3HeaderLen+len(ext)+len(kept)+len(frame)+len(padding)+len(audio))
	header := make([]byte, id3HeaderLen)
	copy(header, "ID3")
	header[3], header[4], header[5] = major, minor, flags
	total := len(ext) + len(kept) + len(frame) + len(padding)
	if total > 0x0fffffff {
		return nil, errors.New("ID3v2 tag too large")
	}
	putSyncsafe(header[6:10], total)
	out = append(out, header...)
	out = append(out, ext...)
	out = append(out, kept...)
	out = append(out, frame...)
	out = append(out, padding...)
	out = append(out, audio...)
	return out, nil
}

// usltFrame 生成 USLT 帧：UTF-8 编码、语言、空的内容描述符、歌词全文。
func usltFrame(text string, major byte) []byte {
	lang := "eng"
	for _, r := range text {
		if unicode.Is(unicode.Han, r) {
			lang = "chi"
			break
		}
	}
	body := make([]byte, 0, 5+len(text))
	body = append(body, 0x03, lang[0], lang[1], lang[2], 0x00)
	body = append(body, text...)

	frame := make([]byte, id3HeaderLen, id3HeaderLen+len(body))
	copy(frame, "USLT")
	if major == 4 {
		putSyncsafe(frame[4:8], len(body))
	} else {
		binary.BigEndian.PutUint32(frame[4:8], uint32(len(body)))
	}
	return append(frame, body...)
}

// usltEmpty 判断 USLT 帧里除了编码、语言、内容描述符之外是否没有任何歌词文本。
func usltEmpty(b []byte) bool {
	if len(b) < 4 {
		return true
	}
	delim := []byte{0}
	if b[0] == 1 || b[0] == 2 {
		delim = []byte{0, 0}
	}
	rest := b[4:]
	i := bytes.Index(rest, delim)
	if i < 0 {
		return true
	}
	text := rest[i+len(delim):]
	if b[0] == 0 || b[0] == 3 {
		return len(bytes.TrimSpace(text)) == 0
	}
	return len(text) == 0
}
