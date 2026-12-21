//go:build android

package main

import (
	"os"
	"path/filepath"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// defaultStateDir 把状态文件放到应用私有目录。Android 进程没有桌面系统
// 的 ~/.config，os.UserConfigDir 返回的路径不可写也不持久，因此优先使用
// Wails 暴露的 getFilesDir() 路径。
func defaultStateDir() string {
	if p := application.Android.StoragePath(); p != "" {
		return filepath.Join(p, "music-player")
	}
	if dir, err := os.UserConfigDir(); err == nil {
		return filepath.Join(dir, "music-player")
	}
	return filepath.Join(os.TempDir(), "music-player")
}
