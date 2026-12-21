//go:build !android || !cgo

package main

import (
	"context"
	"errors"
)

func pickAndroidFolder(context.Context) (string, error) {
	return "", errors.New("当前平台不支持 Android 文件夹选择")
}
