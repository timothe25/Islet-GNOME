#!/bin/bash
# Compiles po/*.po into the extension's locale folder.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EXT="$ROOT/islet@timothe25.github.io"
for po in "$ROOT"/po/*.po; do
  lang="$(basename "$po" .po)"
  mkdir -p "$EXT/locale/$lang/LC_MESSAGES"
  msgfmt --check -o "$EXT/locale/$lang/LC_MESSAGES/islet.mo" "$po"
done
