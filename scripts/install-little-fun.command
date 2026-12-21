#!/bin/bash
set -euo pipefail

APP_NAME="Little Fun"
APP_PATH="/Applications/${APP_NAME}.app"
DMG_NAME="Little Fun_0.1.0_x64.dmg"

here="$(cd "$(dirname "$0")" && pwd)"
dmg=""

for candidate in \
  "${here}/${DMG_NAME}" \
  "${here}/../${DMG_NAME}" \
  "${HOME}/Downloads/${DMG_NAME}" \
  "${HOME}/Desktop/${DMG_NAME}"
do
  if [ -f "$candidate" ]; then
    dmg="$candidate"
    break
  fi
done

if [ -z "$dmg" ]; then
  echo "找不到 ${DMG_NAME}。"
  echo "请把安装包和这个脚本放在同一文件夹，或放到「下载」/「桌面」后再运行。"
  read -r -p "按回车键退出…"
  exit 1
fi

echo "安装包：${dmg}"
echo "正在安装 ${APP_NAME}…"

# Clear quarantine on the DMG itself so mount is smoother.
xattr -dr com.apple.quarantine "$dmg" 2>/dev/null || true

mount_point="$(mktemp -d "/tmp/little-fun-install.XXXXXX")"
cleanup() {
  hdiutil detach "$mount_point" -quiet >/dev/null 2>&1 || true
  rmdir "$mount_point" >/dev/null 2>&1 || true
}
trap cleanup EXIT

hdiutil attach "$dmg" -nobrowse -readonly -mountpoint "$mount_point" >/dev/null

src_app="${mount_point}/${APP_NAME}.app"
if [ ! -d "$src_app" ]; then
  echo "安装包里没有找到 ${APP_NAME}.app。"
  read -r -p "按回车键退出…"
  exit 1
fi

# Quit a running copy so the replace succeeds.
osascript -e "tell application \"${APP_NAME}\" to quit" >/dev/null 2>&1 || true
sleep 1

rm -rf "$APP_PATH"
ditto "$src_app" "$APP_PATH"

# Remove Gatekeeper quarantine from the installed app.
xattr -dr com.apple.quarantine "$APP_PATH" 2>/dev/null || true

# Local ad-hoc signature helps unsigned builds open after quarantine is cleared.
codesign --force --deep --sign - "$APP_PATH" >/dev/null 2>&1 || true

echo
echo "安装完成：${APP_PATH}"
echo "正在打开…"
open "$APP_PATH"

echo
read -r -p "已打开。按回车键关闭此窗口…"
