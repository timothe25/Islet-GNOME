#!/bin/bash
# Starts a headless GNOME Shell with Islet enabled in self-test mode: every island
# state is shown and saved as a PNG in the output folder, then the shell quits.
# Usage: tests/run-shell.sh <output-folder>   (run in a throwaway container)
set -uo pipefail

OUT="$(realpath -m "${1:-islet-shots}")"
UUID=islet@timothe25.github.io
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$OUT"

DEST="$HOME/.local/share/gnome-shell/extensions/$UUID"
rm -rf "$DEST"
mkdir -p "$(dirname "$DEST")"
cp -r "$ROOT/$UUID" "$DEST"
glib-compile-schemas "$DEST/schemas"

export XDG_RUNTIME_DIR
XDG_RUNTIME_DIR="$(mktemp -d)"
chmod 700 "$XDG_RUNTIME_DIR"
export GSETTINGS_BACKEND=keyfile
export ISLET_SELFTEST="$OUT"
export ISLET_REPO="$ROOT"
# The Extensions app's resource holds the base class of extension preferences.
ISLET_PREFS_RESOURCE="$(ls /usr/share/gnome-shell/org.gnome.Shell.Extensions.src.gresource 2>/dev/null || true)"
# The extensions service needs GNOME Shell's private typelibs (Shew).
ISLET_SHELL_LIBDIR="$(dirname "$(find /usr/lib /usr/lib64 -name 'Shew-*.typelib' 2>/dev/null | head -1)" 2>/dev/null || true)"
export ISLET_SHELL_LIBDIR
echo "Shell private libraries: ${ISLET_SHELL_LIBDIR:-none}"
export ISLET_PREFS_RESOURCE
echo "Extensions app resource: ${ISLET_PREFS_RESOURCE:-none}"
export LANG="${LANG:-fr_FR.UTF-8}"

gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.shell enabled-extensions "['$UUID']"
gsettings set org.gnome.shell welcome-dialog-last-shown-version '999'
gsettings set org.gnome.desktop.interface clock-show-weekday true || true

ARGS=(--headless --virtual-monitor "${ISLET_MONITOR:-1600x900}")
HELP="$(gnome-shell --help 2>&1)"
grep -q -- '--wayland' <<<"$HELP" && ARGS+=(--wayland)
grep -q -- '--no-x11' <<<"$HELP" && ARGS+=(--no-x11)
gnome-shell --version | tee "$OUT/version.txt"

# A real MPRIS player on the session bus, for the player controls.
python3 "$ROOT/tests/fake-mpris.py" "$OUT/mpris.log" >"$OUT/mpris-stderr.log" 2>&1 &
MPRIS_PID=$!

echo "Running: gnome-shell ${ARGS[*]}"
timeout 240 gnome-shell "${ARGS[@]}" >"$OUT/shell.log" 2>&1
STATUS=$?
kill "$MPRIS_PID" 2>/dev/null || true
echo "gnome-shell exited with $STATUS"

grep -E "Islet|islet|JS ERROR|JS WARNING|Extension .* had error|TypeError|ReferenceError|SyntaxError|[Ss]hader|GLSL" "$OUT/shell.log" | grep -v "selftest: shot" | head -200 > "$OUT/errors.txt" || true
cat "$OUT/selftest.log" 2>/dev/null
echo "---- relevant shell log ----"
cat "$OUT/errors.txt"

if [ ! -f "$OUT/done" ]; then
  echo "Self-test did not finish"
  tail -80 "$OUT/shell.log"
  exit 1
fi
if grep -qE "FAILED|JS ERROR|had error|[Ss]hader compilation failed|failed to (compile|link)" "$OUT/selftest.log" "$OUT/errors.txt"; then
  echo "Errors found"
  exit 1
fi
echo "Self-test passed"
