#!/bin/bash
# Builds the release archives in dist/:
#   islet@timothe25.github.io.zip  – for GitHub releases and install.sh
#                                    (compiled settings and translations included)
#   islet-ego.zip                  – for extensions.gnome.org (no development
#                                    self-test, no compiled schema: GNOME 44+
#                                    compiles it at install)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
UUID=islet@timothe25.github.io
SRC="$ROOT/$UUID"
OUT="$ROOT/dist"
rm -rf "$OUT" && mkdir -p "$OUT"

"$ROOT/scripts/build-locale.sh" 2>/dev/null

stage() {
  local dest="$1"
  mkdir -p "$dest"
  cp -r "$SRC/extension.js" "$SRC/prefs.js" "$SRC/metadata.json" "$SRC/stylesheet.css" \
        "$SRC/lib" "$SRC/icons" "$SRC/schemas" "$SRC/locale" "$dest/"
  rm -f "$dest/schemas/gschemas.compiled"
}

# GitHub archive.
TMP="$(mktemp -d)"
stage "$TMP/gh"
glib-compile-schemas "$TMP/gh/schemas"
(cd "$TMP/gh" && zip -qr "$OUT/$UUID.zip" .)

# extensions.gnome.org archive: the self-test hook and module are left out.
stage "$TMP/ego"
rm -f "$TMP/ego/lib/selftest.js"
python3 - "$TMP/ego/extension.js" <<'PY'
import re, sys
path = sys.argv[1]
text = open(path).read()
text = re.sub(r"\n[ \t]*// <selftest>.*?// </selftest>\n", "\n", text, flags=re.S)
text = text.replace("import GLib from 'gi://GLib';\n", "")
open(path, "w").write(text)
PY
(cd "$TMP/ego" && zip -qr "$OUT/islet-ego.zip" .)
rm -rf "$TMP"

if command -v sha256sum >/dev/null; then
  (cd "$OUT" && sha256sum "$UUID.zip" > "$UUID.zip.sha256")
else
  (cd "$OUT" && shasum -a 256 "$UUID.zip" > "$UUID.zip.sha256")
fi
ls -la "$OUT"
