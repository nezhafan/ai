#!/usr/bin/env bash
set -u -o pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT" || exit 1

GO_ROOT="${GO_ROOT:-$HOME/sdk/go1.26.0}"
WAILS_BIN="${WAILS_BIN:-/opt/go/bin/wails3}"
ANDROID_SDK="${ANDROID_HOME:-/opt/www/ai/toolchain/android-sdk}"
ANDROID_NDK="${ANDROID_NDK_HOME:-$ANDROID_SDK/ndk/26.1.10909125}"
JDK_ROOT="${JAVA_HOME:-/opt/www/ai/toolchain/jdk-17.0.20.1+1}"
if [[ -d "$JDK_ROOT/Contents/Home" ]]; then
  JDK_ROOT="$JDK_ROOT/Contents/Home"
fi

export PATH="$GO_ROOT/bin:/opt/go/bin:/opt/homebrew/bin:$PATH"
export GOROOT="$GO_ROOT"
export GOTOOLCHAIN=local
export ANDROID_HOME="$ANDROID_SDK"
export ANDROID_SDK_ROOT="$ANDROID_SDK"
export ANDROID_NDK_HOME="$ANDROID_NDK"
export JAVA_HOME="$JDK_ROOT"
export PATH="$JAVA_HOME/bin:$ANDROID_SDK/platform-tools:$PATH"

results=()

run_target() {
  local name="$1"
  shift
  printf '\n==> %s\n' "$name"
  if "$@"; then
    results+=("PASS  $name")
  else
    results+=("FAIL  $name")
  fi
}

package_mac() {
  CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=12.0 \
    "$WAILS_BIN" task package
}

package_windows() {
  CGO_ENABLED=0 "$WAILS_BIN" task windows:build ARCH=amd64
  if command -v makensis >/dev/null 2>&1; then
    CGO_ENABLED=0 "$WAILS_BIN" task windows:package ARCH=amd64
  else
    printf '未检测到 makensis，仅生成便携 EXE。\n'
  fi
}

package_apk() {
  CGO_ENABLED=1 "$WAILS_BIN" task android:package ARCH=arm64
}

choose() {
  printf '选择打包目标：\n'
  printf '  1) macOS .app\n'
  printf '  2) Windows .exe\n'
  printf '  3) Android APK\n'
  printf '  4) 全部\n'
  printf '输入 1-4: '
  read -r choice
  case "$choice" in
    1) run_target "macOS" package_mac ;;
    2) run_target "Windows" package_windows ;;
    3) run_target "Android APK" package_apk ;;
    4)
      run_target "macOS" package_mac
      run_target "Windows" package_windows
      run_target "Android APK" package_apk
      ;;
    *)
      printf '无效选项\n'
      exit 2
      ;;
  esac
}

choose
printf '\n打包结果：\n'
printf '%s\n' "${results[@]}"
for item in "${results[@]}"; do
  [[ "$item" == PASS* ]] || exit 1
done
