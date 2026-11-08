#!/bin/zsh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
APP="$ROOT/AppBox.app"
SWIFT_BIN="${APPBOX_SWIFT:-swift}"

cd "$ROOT"
"$SWIFT_BIN" build -c release -Xswiftc -gnone

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
mkdir -p "$APP/Contents/Resources"
cp "$ROOT/.build/release/AppBox" "$APP/Contents/MacOS/AppBox"
cp "$ROOT/Resources/Info.plist" "$APP/Contents/Info.plist"
cp "$ROOT/Resources/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"
chmod +x "$APP/Contents/MacOS/AppBox"
codesign --force --deep --sign - "$APP"

echo "Built $APP"
