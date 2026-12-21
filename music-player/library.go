package main

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"

	"github.com/dhowden/tag"
)

var audioExts = map[string]bool{
	".mp3": true, ".flac": true, ".wav": true, ".m4a": true,
	".aac": true, ".ogg": true, ".opus": true,
}

type Track struct {
	Path string `json:"path"`
	Name string `json:"name"`
}

func scanFolder(root string) []Track {
	tracks := []Track{}
	entries, err := os.ReadDir(root)
	if err != nil {
		return tracks
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		if audioExts[strings.ToLower(filepath.Ext(entry.Name()))] {
			tracks = append(tracks, Track{Path: filepath.Join(root, entry.Name()), Name: entry.Name()})
		}
	}
	sort.Slice(tracks, func(i, j int) bool { return tracks[i].Path < tracks[j].Path })
	return tracks
}

type Line struct {
	T    float64 `json:"t"`
	Text string  `json:"text"`
}

type Meta struct {
	Title       string `json:"title"`
	Artist      string `json:"artist"`
	LyricSource string `json:"lyricSource"`
	HasCover    bool   `json:"hasCover"`
	Lines       []Line `json:"lines"`
}

// fileTags 是从文件标签里读到的原始信息。
type fileTags struct {
	Title, Artist, Lyrics string
	HasPicture            bool
}

func readFileTags(path string) fileTags {
	f, err := os.Open(path)
	if err != nil {
		return fileTags{}
	}
	defer f.Close()
	md, err := tag.ReadFrom(f)
	if err != nil {
		return fileTags{}
	}
	return fileTags{
		Title:      strings.TrimSpace(md.Title()),
		Artist:     strings.TrimSpace(md.Artist()),
		Lyrics:     strings.TrimSpace(md.Lyrics()),
		HasPicture: md.Picture() != nil && len(md.Picture().Data) > 0,
	}
}

func readTags(path string) (title, artist, lyrics string) {
	t := readFileTags(path)
	return t.Title, t.Artist, t.Lyrics
}

// splitTrackName 按 “-” 把去掉扩展名后的文件名拆成前后两段，并去掉首尾空格。
// 全角 “－” 也当作 “-” 处理。
func splitTrackName(name string) (left, right string, ok bool) {
	stem := strings.TrimSuffix(filepath.Base(name), filepath.Ext(name))
	stem = strings.NewReplacer("－", "-", "–", "-", "—", "-").Replace(stem)
	parts := strings.Split(stem, "-")
	if len(parts) < 2 {
		return strings.TrimSpace(stem), "", false
	}
	left = strings.TrimSpace(parts[0])
	var rest []string
	for _, part := range parts[1:] {
		if part = strings.TrimSpace(part); part != "" {
			rest = append(rest, part)
		}
	}
	if left == "" || len(rest) == 0 {
		return strings.TrimSpace(stem), "", false
	}
	return left, strings.Join(rest, " "), true
}

// filenameArtistOnLeft 根据同一批文件名中 “-” 两侧名字的重复次数，判断歌手列在哪一边。
// 前边有名字重复、后边都唯一时，前边是歌手列；反之亦然。两边都有重复时，
// 重复次数多的一边是歌手列；两边名字都只出现一次时，默认前边是歌名、后边是歌手。
// 两边最大计数相同时，同样按默认的“前歌名、后歌手”处理。
func filenameArtistOnLeft(names []string) bool {
	leftCounts := map[string]int{}
	rightCounts := map[string]int{}
	for _, name := range names {
		left, right, ok := splitTrackName(name)
		if !ok {
			continue
		}
		leftCounts[left]++
		rightCounts[right]++
	}
	leftMax, rightMax := 0, 0
	for _, n := range leftCounts {
		if n > leftMax {
			leftMax = n
		}
	}
	for _, n := range rightCounts {
		if n > rightMax {
			rightMax = n
		}
	}
	if leftMax >= 2 && rightMax >= 2 {
		return leftMax > rightMax
	}
	return leftMax >= 2
}

// filenameMeta 返回按文件名规则得到的歌名和歌手：分割后只有一段时歌手显示“无”。
func filenameMeta(name string, artistOnLeft bool) (title, artist string) {
	left, right, ok := splitTrackName(name)
	if !ok {
		return left, "无"
	}
	if artistOnLeft {
		return right, left
	}
	return left, right
}

func filenameMetaInFolder(path string) (title, artist string) {
	tracks := scanFolder(filepath.Dir(path))
	names := make([]string, 0, len(tracks)+1)
	for _, t := range tracks {
		names = append(names, t.Name)
	}
	if len(names) == 0 {
		names = append(names, filepath.Base(path))
	}
	return filenameMeta(filepath.Base(path), filenameArtistOnLeft(names))
}

func readMeta(path string) Meta {
	tags := readFileTags(path)
	lyrics := tags.Lyrics
	m := Meta{
		Title:       tags.Title,
		Artist:      tags.Artist,
		LyricSource: "暂无歌词",
		HasCover:    tags.HasPicture,
		Lines:       []Line{},
	}
	if m.Title == "" || m.Artist == "" {
		fileName, fileArtist := filenameMetaInFolder(path)
		if m.Title == "" {
			m.Title = fileName
		}
		if m.Artist == "" {
			m.Artist = fileArtist
		}
	}

	lrc := strings.TrimSuffix(path, filepath.Ext(path)) + ".lrc"
	var lrcLines []Line
	if b, err := os.ReadFile(lrc); err == nil {
		lrcLines = parseLyrics(string(b))
	}
	if lyrics != "" {
		m.LyricSource = "内嵌歌词"
		m.Lines = parseLyrics(lyrics)
		if len(lrcLines) > 0 {
			audioInfo, audioErr := os.Stat(path)
			lrcInfo, lrcErr := os.Stat(lrc)
			if audioErr == nil && lrcErr == nil && lrcInfo.ModTime().After(audioInfo.ModTime()) {
				m.LyricSource = "LRC 文件"
				m.Lines = lrcLines
			}
		}
		return m
	}

	if len(lrcLines) > 0 {
		m.LyricSource = "LRC 文件"
		m.Lines = lrcLines
	}
	return m
}

// TrackInfo 是歌曲列表里的一行：文件名加上标签里的歌名和歌手。
type TrackInfo struct {
	Path   string `json:"path"`
	Name   string `json:"name"`
	Title  string `json:"title"`
	Artist string `json:"artist"`
}

// readTrackInfos 并发读取标签（最多 8 个 goroutine），返回顺序与输入一致。
// 内嵌的标题、歌手优先；缺失的字段按文件名 “歌手 - 歌名” 的重复规律回退。
func readTrackInfos(tracks []Track) []TrackInfo {
	out := make([]TrackInfo, len(tracks))
	names := make([]string, len(tracks))
	for i, t := range tracks {
		names[i] = t.Name
	}
	artistOnLeft := filenameArtistOnLeft(names)
	sem := make(chan struct{}, 8)
	var wg sync.WaitGroup
	for i, t := range tracks {
		fileTitle, fileArtist := filenameMeta(t.Name, artistOnLeft)
		out[i] = TrackInfo{
			Path:   t.Path,
			Name:   t.Name,
			Title:  fileTitle,
			Artist: fileArtist,
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			title, artist, _ := readTags(t.Path)
			if title != "" {
				out[i].Title = title
			}
			if artist != "" {
				out[i].Artist = artist
			}
		}()
	}
	wg.Wait()
	return out
}

var (
	timeRe = regexp.MustCompile(`\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]`)
	metaRe = regexp.MustCompile(`^\[[a-zA-Z]+:[^\]]*\]$`)
)

// parseLyrics 同时支持带时间轴的 LRC 和纯文本歌词；纯文本行的 T 为 -1。
func parseLyrics(s string) []Line {
	var out []Line
	for _, raw := range strings.Split(s, "\n") {
		raw = strings.TrimSpace(strings.TrimSuffix(raw, "\r"))
		if raw == "" {
			continue
		}
		stamps := timeRe.FindAllStringSubmatch(raw, -1)
		if len(stamps) == 0 {
			if !metaRe.MatchString(raw) {
				out = append(out, Line{T: -1, Text: raw})
			}
			continue
		}
		text := strings.TrimSpace(timeRe.ReplaceAllString(raw, ""))
		for _, m := range stamps {
			min, _ := strconv.Atoi(m[1])
			sec, _ := strconv.Atoi(m[2])
			frac := 0.0
			if m[3] != "" {
				frac, _ = strconv.ParseFloat("0."+m[3], 64)
			}
			out = append(out, Line{T: float64(min*60+sec) + frac, Text: text})
		}
	}

	timed := make([]Line, 0, len(out))
	for _, l := range out {
		if l.T >= 0 {
			timed = append(timed, l)
		}
	}
	if len(timed) == 0 {
		return out
	}
	sort.SliceStable(timed, func(i, j int) bool { return timed[i].T < timed[j].T })
	return timed
}
