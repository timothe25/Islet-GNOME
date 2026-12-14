#!/bin/bash
# Islet for GNOME – installer.
#   curl -fsSL https://raw.githubusercontent.com/timothe25/Islet-GNOME/main/install.sh | bash
#
# Downloads the latest release, checks its SHA-256, installs it for the current user
# (no sudo) and enables it. GNOME loads new extensions at the next login on Wayland.
set -euo pipefail

UUID="islet@timothe25.github.io"
REPO="timothe25/Islet-GNOME"
BASE="https://github.com/$REPO/releases/latest/download"

say() { printf '\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

command -v gnome-shell >/dev/null || fail "GNOME Shell not found: Islet is a GNOME extension."
command -v gnome-extensions >/dev/null || fail "The gnome-extensions tool is missing (package gnome-shell)."
command -v curl >/dev/null || fail "curl is required."

VERSION="$(gnome-shell --version | grep -oE '[0-9]+' | head -1)"
if [ "$VERSION" -lt 46 ]; then
  fail "GNOME $VERSION is too old: Islet needs GNOME 46 or later."
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

say "Downloading Islet…"
curl -fsSL -o "$TMP/$UUID.zip" "$BASE/$UUID.zip"
curl -fsSL -o "$TMP/$UUID.zip.sha256" "$BASE/$UUID.zip.sha256"
(cd "$TMP" && sha256sum -c "$UUID.zip.sha256" >/dev/null) || fail "Checksum mismatch: download aborted."

say "Installing…"
gnome-extensions install --force "$TMP/$UUID.zip"

# Enable now if the shell already knows it, otherwise at next login.
if ! gnome-extensions enable "$UUID" 2>/dev/null; then
  CURRENT="$(gsettings get org.gnome.shell enabled-extensions)"
  if [[ "$CURRENT" != *"$UUID"* ]]; then
    if [[ "$CURRENT" == "@as []" || "$CURRENT" == "[]" ]]; then
      gsettings set org.gnome.shell enabled-extensions "['$UUID']"
    else
      gsettings set org.gnome.shell enabled-extensions "${CURRENT%]}, '$UUID']"
    fi
  fi
  say "Islet is installed. Log out and back in to start it (GNOME loads new extensions at login)."
else
  say "Islet is installed and enabled. Click the clock at the top of the screen."
fi
gsettings set org.gnome.shell disable-user-extensions false 2>/dev/null || true
