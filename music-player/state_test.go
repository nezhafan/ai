package main

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func newTestStore(t *testing.T) (*Store, string) {
	t.Helper()
	file := filepath.Join(t.TempDir(), "state.json")
	return newStoreAt(file), file
}

func TestNewStoreAtStartsWithDefaults(t *testing.T) {
	s, _ := newTestStore(t)
	st := s.snapshot()
	if st.Volume != 68 || st.Mode != "order" || st.Folder != "" {
		t.Fatalf("defaults = %+v, want volume 68 / mode order / no folder", st)
	}
	if len(st.Folders) != 0 {
		t.Fatalf("Folders = %+v, want empty", st.Folders)
	}
}

func TestNewStoreAtNormalizesBrokenStateFile(t *testing.T) {
	file := filepath.Join(t.TempDir(), "state.json")
	if err := os.WriteFile(file, []byte(`{"folders":null,"folder":"","volume":999,"mode":"bogus"}`), 0o600); err != nil {
		t.Fatalf("seed state: %v", err)
	}

	st := newStoreAt(file).snapshot()
	if st.Volume != 68 {
		t.Errorf("Volume = %d, want fallback 68", st.Volume)
	}
	if st.Mode != "order" {
		t.Errorf("Mode = %q, want fallback %q", st.Mode, "order")
	}
	if len(st.Folders) != 0 {
		t.Errorf("Folders = %+v, want empty", st.Folders)
	}
}

func TestTouchKeepsMostRecentFirstAndCapsHistory(t *testing.T) {
	s, _ := newTestStore(t)
	var last string
	for i := 0; i < maxFolders+2; i++ {
		last = fmt.Sprintf("/music/folder-%02d", i)
		s.touch(last)
	}

	st := s.snapshot()
	if len(st.Folders) != maxFolders {
		t.Fatalf("len(Folders) = %d, want %d", len(st.Folders), maxFolders)
	}
	if st.Folders[0].Path != last {
		t.Fatalf("Folders[0] = %q, want %q", st.Folders[0].Path, last)
	}
	if st.Folder != last {
		t.Fatalf("Folder = %q, want %q", st.Folder, last)
	}
}

func TestTouchReopeningFolderMovesItToFront(t *testing.T) {
	s, _ := newTestStore(t)
	s.touch("/music/a")
	s.touch("/music/b")
	s.touch("/music/a")

	st := s.snapshot()
	if len(st.Folders) != 2 {
		t.Fatalf("Folders = %+v, want 2 entries", st.Folders)
	}
	if st.Folders[0].Path != "/music/a" || st.Folders[1].Path != "/music/b" {
		t.Fatalf("Folders = %+v, want a then b", st.Folders)
	}
}

func TestUpdatePersistsAcrossReload(t *testing.T) {
	s, file := newTestStore(t)
	s.touch("/music/a")
	s.update("/music/a", "/music/a/x.mp3", 42.5, 30, "loop")

	reloaded := newStoreAt(file).snapshot()
	if reloaded.Volume != 30 || reloaded.Mode != "loop" || reloaded.Folder != "/music/a" {
		t.Fatalf("reloaded state = %+v, want volume 30 / mode loop / folder /music/a", reloaded)
	}
	entry, ok := newStoreAt(file).entry("/music/a")
	if !ok {
		t.Fatal("entry(/music/a) missing after reload")
	}
	if entry.LastTrack != "/music/a/x.mp3" || entry.LastPos != 42.5 {
		t.Fatalf("entry = %+v, want lastTrack x.mp3 at 42.5", entry)
	}
}

func TestUpdateIgnoresOutOfRangeVolume(t *testing.T) {
	s, _ := newTestStore(t)
	s.update("/music/a", "", 0, 150, "")
	if got := s.snapshot().Volume; got != 68 {
		t.Fatalf("Volume = %d, want unchanged 68", got)
	}
}

func TestRemoveFallsBackToNextFolder(t *testing.T) {
	s, _ := newTestStore(t)
	s.touch("/music/a")
	s.touch("/music/b")

	st := s.remove("/music/b")
	if len(st.Folders) != 1 || st.Folders[0].Path != "/music/a" {
		t.Fatalf("Folders = %+v, want only /music/a", st.Folders)
	}
	if st.Folder != "/music/a" {
		t.Fatalf("Folder = %q, want %q", st.Folder, "/music/a")
	}
}

func TestAllowedOnlyAcceptsAudioInsideKnownFolders(t *testing.T) {
	s, _ := newTestStore(t)
	s.touch("/music/a")

	cases := []struct {
		path string
		want bool
	}{
		{"/music/a/x.mp3", true},
		{"/music/a/sub/y.flac", true},
		{"/music/b/x.mp3", false},
		{"/music/a/../b/x.mp3", false},
		{"/music/a/x.txt", false},
		{"", false},
	}
	for _, c := range cases {
		if got := s.allowed(c.path); got != c.want {
			t.Errorf("allowed(%q) = %v, want %v", c.path, got, c.want)
		}
	}
}

func TestStoreKeepsShuffleMode(t *testing.T) {
	s, file := newTestStore(t)
	s.update("/music", "", 0, 68, "shuffle")

	if got := newStoreAt(file).snapshot().Mode; got != "shuffle" {
		t.Fatalf("Mode = %q, want shuffle", got)
	}
}
