#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="${1:?Usage: package-macos-dmg.sh <version>}"
SOURCE="${ROOT}/dist/SoftPLC-macos-arm64"
APP="${ROOT}/dist/SoftPLC.app"
STAGING="${ROOT}/dist/macos-dmg-staging"
CONTENTS="${APP}/Contents"
MACOS="${CONTENTS}/MacOS"

rm -rf "$APP" "$STAGING"
mkdir -p "$MACOS" "$STAGING"
cp -R "${SOURCE}/." "$MACOS/"

# npm packages may contain repository metadata (for example iconv-lite/.github).
# These files are not runtime resources and can make codesign --deep reject the
# app bundle as an invalid nested code object. Remove VCS/CI metadata before signing.
find "$MACOS" -type d \( -name .git -o -name .github -o -name .svn \) -prune -exec rm -rf {} +

# Keep the app bundle free of macOS metadata files copied from development hosts.
find "$MACOS" -type f \( -name .DS_Store -o -name '._*' \) -delete
cat > "${CONTENTS}/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>SoftPLC</string>
<key>CFBundleIdentifier</key><string>com.softplc.runtime</string>
<key>CFBundleName</key><string>SoftPLC</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${VERSION}</string>
<key>CFBundleVersion</key><string>${VERSION}</string>
<key>LSMinimumSystemVersion</key><string>12.0</string>
</dict></plist>
PLIST
plutil -lint "${CONTENTS}/Info.plist"
codesign --deep --force --sign - --timestamp=none "${APP}"
codesign --verify --deep --strict --verbose=2 "${APP}"
ln -s /Applications "${STAGING}/Applications"
cp -R "$APP" "${STAGING}/SoftPLC.app"
hdiutil create -volname "SoftPLC ${VERSION}" -srcfolder "$STAGING" -ov -format UDZO "${ROOT}/dist/SoftPLC-${VERSION}-macos-arm64.dmg"
echo "Created ${ROOT}/dist/SoftPLC-${VERSION}-macos-arm64.dmg"
