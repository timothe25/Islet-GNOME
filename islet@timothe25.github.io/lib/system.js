// SPDX-License-Identifier: MIT
// System events the island shows: volume and brightness (instead of GNOME's OSD),
// charging, Bluetooth audio devices, notifications (instead of banners) and
// screenshots.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as OsdWindow from 'resource:///org/gnome/shell/ui/osdWindow.js';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

// MARK: OSD

/** What an OSD call shows, whatever the GNOME version's signature. */
function parseOsd(args) {
    const index = args.findIndex(a => a instanceof Gio.Icon);
    if (index < 0)
        return null;
    const icon = args[index];
    const label = args[index + 1] ?? null;
    let level = args[index + 2];
    let maxLevel = args[index + 3];
    if (level && typeof level === 'object') {
        // GNOME 49+: show(icon, label, {monitorIndex: {level, maxLevel}})
        const first = Object.values(level).find(v => v && typeof v.level === 'number');
        maxLevel = first?.maxLevel;
        level = first?.level;
    }
    if (typeof level !== 'number')
        return null;
    const names = icon.get_names?.() ?? [icon.to_string() ?? ''];
    const name = names.join(' ');
    let kind = null;
    if (/audio-volume|audio-output|audio-speakers|audio-headphones/.test(name))
        kind = 'volume';
    else if (/microphone|audio-input/.test(name))
        kind = 'microphone';
    else if (/keyboard-brightness/.test(name))
        kind = 'keyboard';
    else if (/display-brightness|brightness/.test(name))
        kind = 'brightness';
    if (!kind)
        return null;
    return {kind, icon, label, level, maxLevel: typeof maxLevel === 'number' && maxLevel > 0 ? maxLevel : 1};
}

/**
 * Routes volume and brightness OSDs to the island. GNOME's own OSD is skipped
 * only while the island takes it (setting on, island ready).
 */
export class OsdInterceptor {
    constructor(injections, handler) {
        const proto = OsdWindow.OsdWindowManager.prototype;
        let depth = 0;
        for (const method of ['show', 'showOne', 'showAll']) {
            if (typeof proto[method] !== 'function')
                continue;
            injections.overrideMethod(proto, method, original => function (...args) {
                // showOne() calls show(): only the outermost call counts.
                if (depth === 0) {
                    const info = parseOsd(args);
                    if (info && handler(info))
                        return undefined;
                }
                depth++;
                try {
                    return original.apply(this, args);
                } finally {
                    depth--;
                }
            });
        }
    }
}

// MARK: Battery

const UPowerDeviceIface = `<node>
<interface name="org.freedesktop.UPower.Device">
  <property name="Type" type="u" access="read"/>
  <property name="State" type="u" access="read"/>
  <property name="Percentage" type="d" access="read"/>
  <property name="IsPresent" type="b" access="read"/>
  <property name="TimeToFull" type="x" access="read"/>
  <property name="TimeToEmpty" type="x" access="read"/>
</interface>
</node>`;
const UPowerDeviceProxy = Gio.DBusProxy.makeProxyWrapper(UPowerDeviceIface);

export const BatteryState = {CHARGING: 1, DISCHARGING: 2, EMPTY: 3, FULL: 4, PENDING_CHARGE: 5, PENDING_DISCHARGE: 6};

/** Signals: 'plugged' (started charging), 'low' (20 %, 10 %), 'changed'. */
export class BatteryService extends EventEmitter {
    constructor() {
        super();
        this.available = false;
        this.percentage = 0;
        this.state = 0;
        this._lowNotified = 100;
        this._proxy = new UPowerDeviceProxy(Gio.DBus.system, 'org.freedesktop.UPower',
            '/org/freedesktop/UPower/devices/DisplayDevice', (proxy, error) => {
                if (error)
                    return;
                this._sync(true);
                proxy.connectObject('g-properties-changed', () => this._sync(false), this);
            });
    }

    get charging() {
        return [BatteryState.CHARGING, BatteryState.FULL, BatteryState.PENDING_CHARGE].includes(this.state);
    }

    _sync(initial) {
        const p = this._proxy;
        // Type 2 = battery. Desktops have no battery: nothing to show.
        this.available = p.IsPresent && p.Type === 2;
        const wasCharging = this.charging;
        this.state = p.State;
        this.percentage = Math.round(p.Percentage ?? 0);
        if (!this.available)
            return;
        if (!initial && this.charging && !wasCharging && this.state !== BatteryState.FULL)
            this.emit('plugged');
        if (this.charging) {
            this._lowNotified = 100;
        } else {
            for (const threshold of [10, 20]) {
                if (this.percentage <= threshold && this._lowNotified > threshold) {
                    this._lowNotified = threshold;
                    if (!initial)
                        this.emit('low');
                    break;
                }
            }
        }
        this.emit('changed');
    }

    destroy() {
        this._proxy?.disconnectObject(this);
        this._proxy = null;
    }
}

// MARK: Bluetooth

/** Signals: 'connected' (device), when an audio or input device connects. */
export class BluetoothService extends EventEmitter {
    constructor() {
        super();
        this._devices = new Map(); // path -> {connected}
        this._timeouts = new Set();
        this._ready = false;
        this._manager = null;
        Gio.DBusObjectManagerClient.new_for_bus(Gio.BusType.SYSTEM, Gio.DBusObjectManagerClientFlags.DO_NOT_AUTO_START,
            'org.bluez', '/', null, null, (_o, res) => {
                try {
                    this._manager = Gio.DBusObjectManagerClient.new_for_bus_finish(res);
                } catch {
                    return; // No BlueZ: nothing to follow.
                }
                for (const object of this._manager.get_objects())
                    this._track(object, true);
                this._manager.connectObject(
                    'object-added', (_m, object) => this._track(object, false),
                    'interface-proxy-properties-changed', (_m, _obj, proxy) => this._changed(proxy),
                    this);
                this._ready = true;
            });
    }

    _deviceProxy(object) {
        return object.get_interface('org.bluez.Device1');
    }

    _track(object, initial) {
        const proxy = this._deviceProxy(object);
        if (!proxy)
            return;
        const connected = proxy.get_cached_property('Connected')?.unpack() ?? false;
        this._devices.set(proxy.get_object_path(), {connected});
        if (connected && !initial)
            this._announce(proxy);
    }

    _changed(proxy) {
        if (proxy.get_interface_name() !== 'org.bluez.Device1' && proxy.get_interface_name() !== 'org.bluez.Battery1')
            return;
        const path = proxy.get_object_path();
        const device = this._manager.get_interface(path, 'org.bluez.Device1');
        if (!device)
            return;
        const connected = device.get_cached_property('Connected')?.unpack() ?? false;
        const known = this._devices.get(path);
        this._devices.set(path, {connected});
        if (connected && known && !known.connected)
            this._announce(device);
    }

    _announce(device) {
        const prop = name => device.get_cached_property(name)?.unpack();
        const icon = prop('Icon') ?? '';
        // Only what's worth a glance: headphones, speakers, keyboards, mice, controllers.
        if (!/audio|headset|headphone|speaker|input|phone|gaming/.test(icon))
            return;
        const path = device.get_object_path();
        // The battery arrives a moment after the connection.
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1200, () => {
            this._timeouts.delete(id);
            const battery = this._manager?.get_interface(path, 'org.bluez.Battery1');
            const percentage = battery?.get_cached_property('Percentage')?.unpack();
            this.emit('connected', {
                name: prop('Alias') ?? prop('Name') ?? '',
                icon: deviceIcon(icon),
                battery: typeof percentage === 'number' ? percentage : null,
            });
            return GLib.SOURCE_REMOVE;
        });
        this._timeouts.add(id);
    }

    destroy() {
        this._timeouts.forEach(id => GLib.source_remove(id));
        this._timeouts.clear();
        this._manager?.disconnectObject(this);
        this._manager = null;
        this._devices.clear();
    }
}

function deviceIcon(bluezIcon) {
    if (/headset|headphone/.test(bluezIcon))
        return 'audio-headphones-symbolic';
    if (/speaker|audio-card/.test(bluezIcon))
        return 'audio-speakers-symbolic';
    if (/keyboard/.test(bluezIcon))
        return 'input-keyboard-symbolic';
    if (/mouse/.test(bluezIcon))
        return 'input-mouse-symbolic';
    if (/gaming/.test(bluezIcon))
        return 'input-gaming-symbolic';
    if (/phone/.test(bluezIcon))
        return 'phone-symbolic';
    return 'bluetooth-active-symbolic';
}

// MARK: Notifications

/**
 * Hands new banners to the island instead of GNOME's banner at the top of the
 * screen, keeping everything else: the notification stays in GNOME's list,
 * sounds play, Do Not Disturb and full-screen apps are respected (GNOME decides
 * whether a banner should show; the island only changes where).
 */
export class BannerInterceptor {
    constructor(handler) {
        const tray = Main.messageTray;
        this._tray = tray;
        this._idle = 0;
        const original = tray._showNotification;
        if (typeof original !== 'function')
            return;
        this._original = original;
        const self = this;
        tray._showNotification = function () {
            const notification = this._notificationQueue?.[0];
            if (!notification || !handler(notification, true))
                return original.call(this);
            this._notificationQueue.shift();
            this.emit('queue-changed');
            notification.acknowledged = true;
            try {
                notification.playSound();
            } catch {
                // Older versions play the sound elsewhere.
            }
            handler(notification, false);
            // GNOME shows one banner per state update: let the next one through.
            if (!self._idle) {
                self._idle = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    self._idle = 0;
                    this._updateState();
                    return GLib.SOURCE_REMOVE;
                });
            }
            return undefined;
        };
    }

    destroy() {
        if (this._idle)
            GLib.source_remove(this._idle);
        if (this._original)
            delete this._tray._showNotification; // back to the prototype's method
        this._tray = null;
    }
}

/** All notifications in GNOME's list, newest first. */
export function listNotifications() {
    const out = [];
    for (const source of Main.messageTray.getSources()) {
        for (const notification of source.notifications ?? [])
            out.push(notification);
    }
    out.sort((a, b) => (b.datetime?.to_unix?.() ?? 0) - (a.datetime?.to_unix?.() ?? 0));
    return out;
}

/** Signals: 'changed' whenever a notification is added or removed. */
export class NotificationList extends EventEmitter {
    constructor() {
        super();
        const tray = Main.messageTray;
        const watch = source => source.connectObject(
            'notification-added', () => this.emit('changed'),
            'notification-removed', () => this.emit('changed'),
            this);
        tray.getSources().forEach(watch);
        tray.connectObject(
            'source-added', (_t, source) => {
                watch(source);
                this.emit('changed');
            },
            'source-removed', (_t, source) => {
                source.disconnectObject(this);
                this.emit('changed');
            }, this);
    }

    destroy() {
        Main.messageTray.disconnectObject(this);
        Main.messageTray.getSources().forEach(s => s.disconnectObject(this));
    }
}

// MARK: Screenshots

/** Signals: 'taken' (Gio.File). */
export class ScreenshotWatcher extends EventEmitter {
    constructor() {
        super();
        Main.screenshotUI?.connectObject('screenshot-taken', (_ui, file) => this.emit('taken', file), this);
    }

    destroy() {
        Main.screenshotUI?.disconnectObject(this);
    }
}
