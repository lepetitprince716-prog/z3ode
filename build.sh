#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
out="${1:-build}"
app="$out/Herdr Desktop.app"
bun install --frozen-lockfile
(cd web && pnpm install --frozen-lockfile && pnpm build)
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/web"
cp mac/Info.plist "$app/Contents/Info.plist"
if [ -n "${HERDR_DESKTOP_BUNDLE_ID:-}" ]; then plutil -replace CFBundleIdentifier -string "$HERDR_DESKTOP_BUNDLE_ID" "$app/Contents/Info.plist"; fi
icon="${HERDR_DESKTOP_ICON:-}"
if [ -n "$icon" ]; then cp "$icon" "$app/Contents/Resources/AppIcon.icns"; fi
rsync -a --delete web/dist/ "$app/Contents/Resources/web/"
bun build --compile --minify server/main.ts --outfile "$app/Contents/Resources/herdr-desktop-server"
swiftc -O -swift-version 5 -enable-bare-slash-regex mac/*.swift -o "$app/Contents/MacOS/HerdrDesktop"
codesign --force --deep --sign "${HERDR_DESKTOP_IDENTITY:--}" "$app"
echo "$app"
