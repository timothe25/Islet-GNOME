#!/bin/bash
# Containers have no system bus: start one with mock logind and UPower (a laptop
# battery), which GNOME Shell needs, then run the given command.
set -euo pipefail
mkdir -p /run/dbus
rm -f /run/dbus/pid /run/dbus/system_bus_socket
dbus-daemon --system --fork
export DBUS_SYSTEM_BUS_ADDRESS=unix:path=/run/dbus/system_bus_socket
python3 -m dbusmock --system --template logind >/tmp/logind.log 2>&1 &
python3 -m dbusmock --system --template upower -p '{"DaemonVersion": "1.90", "OnBattery": true}' >/tmp/upower.log 2>&1 &
for _ in $(seq 50); do
  if dbus-send --system --print-reply --dest=org.freedesktop.login1 /org/freedesktop/login1 \
      org.freedesktop.DBus.Peer.Ping >/dev/null 2>&1; then break; fi
  sleep 0.1
done
# Add a battery (UPower's display device then reports it).
dbus-send --system --print-reply --dest=org.freedesktop.UPower /org/freedesktop/UPower \
  org.freedesktop.DBus.Mock.AddDischargingBattery string:mock_BAT string:'Battery' double:64.0 int64:3600 >/dev/null 2>&1 || true
exec "$@"
