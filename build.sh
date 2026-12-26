#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
out="${1:-build}"
app="$out/z3ode.app"
bun install --frozen-lockfile
(cd web && pnpm install --frozen-lockfile && pnpm build)
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/web"
cp mac/Info.plist "$app/Contents/Info.plist"
icon="${Z3ODE_ICON:-}"
if [ -n "$icon" ]; then cp "$icon" "$app/Contents/Resources/AppIcon.icns"; fi
rsync -a --delete web/dist/ "$app/Contents/Resources/web/"
bun build --compile --minify server/main.ts --outfile "$app/Contents/Resources/z3ode-server"
swiftc -O -swift-version 5 -enable-bare-slash-regex mac/*.swift -o "$app/Contents/MacOS/z3ode"
codesign --force --deep --sign "${Z3ODE_IDENTITY:--}" "$app"
echo "$app"
