#!/bin/zsh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
OUTPUT="$ROOT/.build/manual-tests"
SWIFTC_BIN="${APPBOX_SWIFTC:-swiftc}"
SWIFT_ARGS=()

if [[ -n "${APPBOX_SDK:-}" ]]; then
  SWIFT_ARGS+=(-sdk "$APPBOX_SDK" -target arm64-apple-macos14.0)
fi

mkdir -p "$OUTPUT"

"$SWIFTC_BIN" "${SWIFT_ARGS[@]}" \
  "$ROOT"/Sources/AppBoxCore/*.swift \
  "$ROOT/Tests/TestRunner.swift" \
  -o "$OUTPUT/AppBoxTests"

"$OUTPUT/AppBoxTests"
