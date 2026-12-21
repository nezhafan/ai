//go:build !android

package main

import (
	"os"
	"path/filepath"
)

func defaultStateDir() string {
	dir, err := os.UserConfigDir()
	if err != nil {
		dir = os.TempDir()
	}
	return filepath.Join(dir, "music-player")
}
