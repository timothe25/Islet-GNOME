#!/bin/bash
# Islet pour GNOME – installation.
#   curl -fsSL https://raw.githubusercontent.com/timothe25/Islet-GNOME/main/install.sh | bash
#
# Télécharge la dernière version, vérifie son empreinte SHA-256, l'installe pour
# l'utilisateur courant (sans sudo) et l'active. Sous Wayland, GNOME charge les
# nouvelles extensions à la prochaine ouverture de session.
set -euo pipefail

UUID="islet@timothe25.github.io"
REPO="timothe25/Islet-GNOME"
BASE="https://github.com/$REPO/releases/latest/download"

say() { printf '\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

command -v gnome-shell >/dev/null || fail "GNOME Shell est introuvable : Islet est une extension GNOME."
command -v gnome-extensions >/dev/null || fail "L'outil gnome-extensions est absent (paquet gnome-shell)."
command -v curl >/dev/null || fail "curl est nécessaire."

VERSION="$(gnome-shell --version | grep -oE '[0-9]+' | head -1)"
if [ "$VERSION" -lt 46 ]; then
  fail "GNOME $VERSION est trop ancien : Islet demande GNOME 46 ou plus récent."
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

say "Téléchargement d'Islet…"
curl -fsSL -o "$TMP/$UUID.zip" "$BASE/$UUID.zip"
curl -fsSL -o "$TMP/$UUID.zip.sha256" "$BASE/$UUID.zip.sha256"
(cd "$TMP" && sha256sum -c "$UUID.zip.sha256" >/dev/null) || fail "Empreinte incorrecte : téléchargement annulé."

say "Installation…"
gnome-extensions install --force "$TMP/$UUID.zip"

# Activée tout de suite si GNOME la connaît déjà, sinon à la prochaine session.
if ! gnome-extensions enable "$UUID" 2>/dev/null; then
  CURRENT="$(gsettings get org.gnome.shell enabled-extensions)"
  if [[ "$CURRENT" != *"$UUID"* ]]; then
    if [[ "$CURRENT" == "@as []" || "$CURRENT" == "[]" ]]; then
      gsettings set org.gnome.shell enabled-extensions "['$UUID']"
    else
      gsettings set org.gnome.shell enabled-extensions "${CURRENT%]}, '$UUID']"
    fi
  fi
  say "Islet est installé. Déconnectez-vous puis reconnectez-vous pour le lancer (GNOME charge les nouvelles extensions à l'ouverture de session)."
else
  say "Islet est installé et activé. Cliquez sur l'horloge en haut de l'écran."
fi
gsettings set org.gnome.shell disable-user-extensions false 2>/dev/null || true
