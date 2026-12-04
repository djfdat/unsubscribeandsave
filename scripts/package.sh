#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

FIREFOX_GECKO_ID="${FIREFOX_GECKO_ID:-unsubscribe-and-save@djfdat.github.io}"
FIREFOX_MIN_VERSION="140.0"

# 1. Run test suite
echo "==> Running test suite..."
if command -v node >/dev/null 2>&1; then
  node tests/run-tests.js
elif [ -x "/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc" ]; then
  /System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc tests/run-tests.js
else
  echo "Error: Neither node nor macOS jsc found to run tests." >&2
  exit 1
fi

# 2. Validate base manifest.json and extract version
echo "==> Validating manifest.json..."
VERSION="$(python3 - <<'PY'
import json
import os
import sys

with open("manifest.json", "r", encoding="utf-8") as f:
    manifest = json.load(f)

errors = []

if manifest.get("manifest_version") != 3:
    errors.append("manifest_version must be 3")

name = manifest.get("name", "")
if not name or len(name) > 75:
    errors.append(f"name length must be 1..75 (got {len(name)})")

desc = manifest.get("description", "")
if not desc or len(desc) > 132:
    errors.append(f"description length must be 1..132 for Chrome Web Store (got {len(desc)})")

version = manifest.get("version", "")
if not version:
    errors.append("version is missing")

referenced = []
for icon_path in manifest.get("icons", {}).values():
    referenced.append(icon_path)

action = manifest.get("action", {})
if action.get("default_popup"):
    referenced.append(action["default_popup"])
for icon_path in action.get("default_icon", {}).values():
    referenced.append(icon_path)

bg = manifest.get("background", {})
if bg.get("service_worker"):
    referenced.append(bg["service_worker"])

for cs in manifest.get("content_scripts", []):
    referenced.extend(cs.get("css", []))
    referenced.extend(cs.get("js", []))

options_ui = manifest.get("options_ui", {})
if options_ui.get("page"):
    referenced.append(options_ui["page"])

for path in sorted(set(referenced)):
    if not os.path.isfile(path):
        errors.append(f"Referenced file missing: {path}")

if errors:
    for err in errors:
        print(f"ERROR: {err}", file=sys.stderr)
    sys.exit(1)

print(version)
PY
)"

DIST_DIR="$ROOT_DIR/dist"
CHROME_ZIP="$DIST_DIR/unsubscribe-and-save-chrome-v${VERSION}.zip"
FIREFOX_ZIP="$DIST_DIR/unsubscribe-and-save-firefox-v${VERSION}.zip"

mkdir -p "$DIST_DIR"
rm -f "$CHROME_ZIP" "$FIREFOX_ZIP" "$DIST_DIR/unsubscribe-and-save-v${VERSION}.zip"

# 3. Package Chrome / Edge / Brave (MV3 service_worker)
echo "==> Building Chrome package: $CHROME_ZIP..."
COPYFILE_DISABLE=1 zip -r -X "$CHROME_ZIP" \
  manifest.json \
  assets/icons \
  src \
  -x "*.DS_Store" -x "*/.DS_Store" -x "__MACOSX/*"

# 4. Package Firefox / AMO (MV3 background.scripts + browser_specific_settings.gecko)
echo "==> Building Firefox package: $FIREFOX_ZIP..."
STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "$STAGE_DIR"' EXIT

mkdir -p "$STAGE_DIR/assets"
cp -R assets/icons "$STAGE_DIR/assets/icons"
cp -R src "$STAGE_DIR/src"

python3 - "$STAGE_DIR/manifest.json" "$FIREFOX_GECKO_ID" "$FIREFOX_MIN_VERSION" <<'PY'
import json
import os
import sys

out_path, gecko_id, min_version = sys.argv[1], sys.argv[2], sys.argv[3]

with open("manifest.json", "r", encoding="utf-8") as f:
    manifest = json.load(f)

firefox_bg_scripts = [
    "src/shared/constants.js",
    "src/shared/url-parser.js",
    "src/shared/settings.js",
    "src/background/cancel-page-script.js",
    "src/background/cancellation-runner.js",
    "src/background/service-worker.js",
]

for script in firefox_bg_scripts:
    if not os.path.isfile(script):
        print(f"ERROR: Missing Firefox background script: {script}", file=sys.stderr)
        sys.exit(1)

manifest["background"] = {"scripts": firefox_bg_scripts}
manifest["browser_specific_settings"] = {
    "gecko": {
        "id": gecko_id,
        "strict_min_version": min_version,
        "data_collection_permissions": {
            "required": ["none"]
        },
    }
}

with open(out_path, "w", encoding="utf-8") as f:
    json.dump(manifest, f, indent=2)
    f.write("\n")
PY

(
  cd "$STAGE_DIR"
  COPYFILE_DISABLE=1 zip -r -X "$FIREFOX_ZIP" \
    manifest.json \
    assets/icons \
    src \
    -x "*.DS_Store" -x "*/.DS_Store" -x "__MACOSX/*"
)

# 5. Verify both archives
echo "==> Verifying Chrome archive..."
unzip -t "$CHROME_ZIP" >/dev/null

echo "==> Verifying Firefox archive..."
unzip -t "$FIREFOX_ZIP" >/dev/null

echo "==> Packages created:"
ls -lh "$CHROME_ZIP" "$FIREFOX_ZIP"
