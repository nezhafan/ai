package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

const maxFolders = 10

type Folder struct {
	Path      string  `json:"path"`
	Name      string  `json:"name"`
	LastTrack string  `json:"lastTrack"`
	LastPos   float64 `json:"lastPos"`
}

type State struct {
	Folders []Folder `json:"folders"`
	Folder  string   `json:"folder"`
	Volume  int      `json:"volume"`
	Mode    string   `json:"mode"`
}

type Store struct {
	mu   sync.Mutex
	file string
	st   State
}

func newStore() *Store {
	return newStoreAt(filepath.Join(defaultStateDir(), "state.json"))
}

// newStoreAt 读取指定路径的状态文件；文件不存在或内容损坏时回退到默认值。
func newStoreAt(file string) *Store {
	_ = os.MkdirAll(filepath.Dir(file), 0o755)

	s := &Store{
		file: file,
		st:   State{Folders: []Folder{}, Volume: 68, Mode: "order"},
	}
	if b, err := os.ReadFile(s.file); err == nil {
		_ = json.Unmarshal(b, &s.st)
	}
	if s.st.Folders == nil {
		s.st.Folders = []Folder{}
	}
	if s.st.Volume < 0 || s.st.Volume > 100 {
		s.st.Volume = 68
	}
	if s.st.Mode != "order" && s.st.Mode != "loop" && s.st.Mode != "one" && s.st.Mode != "shuffle" {
		s.st.Mode = "order"
	}
	return s
}

func (s *Store) persist() {
	b, err := json.MarshalIndent(s.st, "", "  ")
	if err != nil {
		return
	}
	_ = os.WriteFile(s.file, b, 0o600)
}

func (s *Store) snapshot() State {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := s.st
	out.Folders = append([]Folder{}, s.st.Folders...)
	return out
}

func (s *Store) entry(path string) (Folder, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, f := range s.st.Folders {
		if f.Path == path {
			return f, true
		}
	}
	return Folder{}, false
}

// touch 把文件夹加入历史（最近使用的排最前）并设为当前文件夹。
func (s *Store) touch(path string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	path = filepath.Clean(path)
	var prev Folder
	rest := make([]Folder, 0, len(s.st.Folders))
	for _, f := range s.st.Folders {
		if f.Path == path {
			prev = f
			continue
		}
		rest = append(rest, f)
	}
	// 重新打开文件夹时保留上次播放的曲目与进度，否则断点续播会被清空。
	entry := Folder{Path: path, Name: filepath.Base(path), LastTrack: prev.LastTrack, LastPos: prev.LastPos}
	s.st.Folders = append([]Folder{entry}, rest...)
	if len(s.st.Folders) > maxFolders {
		s.st.Folders = s.st.Folders[:maxFolders]
	}
	s.st.Folder = path
	s.persist()
}

func (s *Store) setCurrent(path string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.st.Folder = path
	s.persist()
}

func (s *Store) remove(path string) State {
	s.mu.Lock()
	defer s.mu.Unlock()

	rest := make([]Folder, 0, len(s.st.Folders))
	for _, f := range s.st.Folders {
		if f.Path != path {
			rest = append(rest, f)
		}
	}
	s.st.Folders = rest
	if s.st.Folder == path {
		s.st.Folder = ""
		if len(rest) > 0 {
			s.st.Folder = rest[0].Path
		}
	}
	s.persist()

	out := s.st
	out.Folders = append([]Folder{}, s.st.Folders...)
	return out
}

func (s *Store) update(folder, track string, pos float64, volume int, mode string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	for i := range s.st.Folders {
		if s.st.Folders[i].Path == folder {
			s.st.Folders[i].LastTrack = track
			s.st.Folders[i].LastPos = pos
		}
	}
	s.st.Folder = folder
	if volume >= 0 && volume <= 100 {
		s.st.Volume = volume
	}
	if mode != "" {
		s.st.Mode = mode
	}
	s.persist()
}

// allowed 限制只能读取历史文件夹里的音频文件，避免 WebView 任意读取本地文件。
func (s *Store) allowed(p string) bool {
	if p == "" || !audioExts[strings.ToLower(filepath.Ext(p))] {
		return false
	}
	clean := filepath.Clean(p)
	for _, f := range s.snapshot().Folders {
		rel, err := filepath.Rel(f.Path, clean)
		if err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return true
		}
	}
	return false
}
