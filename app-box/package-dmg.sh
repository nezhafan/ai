#!/bin/zsh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
APP="$ROOT/AppBox.app"
DIST="$ROOT/dist"
INFO_PLIST="$APP/Contents/Info.plist"

"$ROOT/build.sh"
codesign --verify --deep --strict "$APP"

VERSION="$(plutil -extract CFBundleShortVersionString raw -o - "$INFO_PLIST")"
DMG="$DIST/AppBox-$VERSION.dmg"
STAGING="$(mktemp -d "${TMPDIR:-/tmp}/appbox-dmg.XXXXXX")"

cleanup() {
  rm -rf "$STAGING"
}
trap cleanup EXIT

mkdir -p "$DIST"
ditto "$APP" "$STAGING/App 盒子.app"
ln -s /Applications "$STAGING/Applications"
rm -f "$DMG"

hdiutil create \
  -volname "App 盒子" \
  -srcfolder "$STAGING" \
  -format UDZO \
  "$DMG"

echo "Built $DMG"
