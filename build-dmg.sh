#!/bin/zsh
set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"
APP="$ROOT/src-tauri/target/release/bundle/macos/拾序.app"
OUT="$ROOT/拾序_0.1.0_x64.dmg"
STAGE="/tmp/fd-dmg-stage"

rm -rf "$STAGE"
mkdir -p "$STAGE"
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"

rm -f "$OUT"
hdiutil create -volname "拾序" -srcfolder "$STAGE" -ov -format UDZO "$OUT"

rm -rf "$STAGE"
echo "DMG_DONE $OUT"
