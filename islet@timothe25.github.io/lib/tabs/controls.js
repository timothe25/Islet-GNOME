// SPDX-License-Identifier: MIT
// Controls: sound, screen and keyboard brightness, quick toggles, eyedropper.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {hex, hslString, rgbString} from '../colorPicker.js';
import {icon, label, textButton, vertical} from '../widgets.js';

const PowerScreenIface = `<node><interface name="org.gnome.SettingsDaemon.Power.Screen">
<property name="Brightness" type="i" access="readwrite"/></interface></node>`;
const PowerKeyboardIface = `<node><interface name="org.gnome.SettingsDaemon.Power.Keyboard">
<property name="Brightness" type="i" access="readwrite"/><property name="Steps" type="i" access="read"/></interface></node>`;
const ScreenProxy = Gio.DBusProxy.makeProxyWrapper(PowerScreenIface);
const KeyboardProxy = Gio.DBusProxy.makeProxyWrapper(PowerKeyboardIface);

/** A row: icon, slider, value. */
function sliderRow(iconName, name) {
    const row = new St.BoxLayout({style_class: 'islet-slider-row', x_expand: true});
    const image = icon(iconName, 16);
    row.add_child(image);
    const slider = new Slider(0);
    slider.x_expand = true;
    slider.accessible_name = name;
    const bin = new St.Bin({child: slider, x_expand: true, reactive: true, can_focus: true, style_class: 'islet-slider-bin'});
    row.add_child(bin);
    const value = label('', 'islet-slider-value');
    row.add_child(value);
    return {row, slider, value, icon: image};
}

class VolumeControl {
    constructor() {
        const {row, slider, value, icon: image} = sliderRow('audio-volume-high-symbolic', _('Volume'));
        this.actor = row;
        this._slider = slider;
        this._value = value;
        this._icon = image;
        this._control = Volume.getMixerControl();
        this._stream = null;
        row.remove_child(image);
        this._mute = new St.Button({child: image, style_class: 'islet-icon-button', accessible_name: _('Mute')});
        row.insert_child_at_index(this._mute, 0);
        this._mute.connect('clicked', () => {
            if (this._stream)
                this._stream.change_is_muted(!this._stream.is_muted);
        });
        slider.connect('notify::value', () => {
            if (this._syncing || !this._stream)
                return;
            const max = this._control.get_vol_max_norm();
            const volume = Math.round(this._slider.value * max);
            this._stream.volume = volume;
            this._stream.push_volume();
            if (this._stream.is_muted && volume > 0)
                this._stream.change_is_muted(false);
            this._syncLabel();
        });
        this._control.connectObject('default-sink-changed', () => this._setStream(), 'state-changed', () => this._setStream(), this);
        this._setStream();
    }

    _setStream() {
        this._stream?.disconnectObject(this);
        this._stream = this._control.get_default_sink();
        this._stream?.connectObject('notify::volume', () => this.sync(), 'notify::is-muted', () => this.sync(), this);
        this.sync();
    }

    sync() {
        this.actor.visible = Boolean(this._stream);
        if (!this._stream)
            return;
        this._syncing = true;
        const max = this._control.get_vol_max_norm();
        this._slider.value = this._stream.is_muted ? 0 : this._stream.volume / max;
        this._syncing = false;
        this._syncLabel();
    }

    _syncLabel() {
        const muted = this._stream?.is_muted;
        const v = this._slider.value;
        this._value.text = muted ? _('Muted') : `${Math.round(v * 100)} %`;
        this._icon.icon_name = muted || v === 0 ? 'audio-volume-muted-symbolic'
            : v < 0.34 ? 'audio-volume-low-symbolic' : v < 0.67 ? 'audio-volume-medium-symbolic' : 'audio-volume-high-symbolic';
    }

    destroy() {
        this._control.disconnectObject(this);
        this._stream?.disconnectObject(this);
    }
}

/** Screen brightness: GNOME 49+ through the shell, earlier through Settings Daemon. */
class BrightnessControl {
    constructor() {
        const {row, slider, value} = sliderRow('display-brightness-symbolic', _('Brightness'));
        this.actor = row;
        this._slider = slider;
        this._value = value;
        this.actor.visible = false;
        this._manager = Main.brightnessManager ?? null;
        if (this._manager) {
            this._manager.connectObject('changed', () => this._bindScale(), this);
            this._bindScale();
        } else {
            this._proxy = new ScreenProxy(Gio.DBus.session, 'org.gnome.SettingsDaemon.Power',
                '/org/gnome/SettingsDaemon/Power', (proxy, error) => {
                    if (error)
                        return;
                    proxy.connectObject('g-properties-changed', () => this.sync(), this);
                    this.sync();
                });
        }
        slider.connect('notify::value', () => {
            if (this._syncing)
                return;
            if (this._scale)
                this._scale.value = this._slider.value;
            else if (this._proxy)
                this._proxy.Brightness = Math.round(this._slider.value * 100);
            this._value.text = `${Math.round(this._slider.value * 100)} %`;
        });
    }

    _bindScale() {
        this._scale?.disconnectObject(this);
        this._scale = this._manager.globalScale ?? null;
        this._scale?.connectObject('notify::value', () => this.sync(), this);
        this.sync();
    }

    sync() {
        let value = null;
        if (this._scale)
            value = this._scale.value;
        else if (this._proxy && typeof this._proxy.Brightness === 'number' && this._proxy.Brightness >= 0)
            value = this._proxy.Brightness / 100;
        this.actor.visible = value !== null;
        if (value === null)
            return;
        this._syncing = true;
        this._slider.value = value;
        this._syncing = false;
        this._value.text = `${Math.round(value * 100)} %`;
    }

    destroy() {
        this._manager?.disconnectObject(this);
        this._scale?.disconnectObject(this);
        this._proxy?.disconnectObject(this);
    }
}

class KeyboardControl {
    constructor() {
        const {row, slider, value} = sliderRow('keyboard-brightness-symbolic', _('Keyboard Brightness'));
        this.actor = row;
        this._slider = slider;
        this._value = value;
        this.actor.visible = false;
        this._proxy = new KeyboardProxy(Gio.DBus.session, 'org.gnome.SettingsDaemon.Power',
            '/org/gnome/SettingsDaemon/Power', (proxy, error) => {
                if (error)
                    return;
                proxy.connectObject('g-properties-changed', () => this.sync(), this);
                this.sync();
            });
        slider.connect('notify::value', () => {
            if (this._syncing || !this._proxy)
                return;
            this._proxy.Brightness = Math.round(this._slider.value * 100);
            this._value.text = `${Math.round(this._slider.value * 100)} %`;
        });
    }

    sync() {
        const b = this._proxy?.Brightness;
        this.actor.visible = typeof b === 'number' && b >= 0;
        if (!this.actor.visible)
            return;
        this._syncing = true;
        this._slider.value = b / 100;
        this._syncing = false;
        this._value.text = `${b} %`;
    }

    destroy() {
        this._proxy?.disconnectObject(this);
    }
}

/** A toggle tied to a boolean or string setting. */
function settingToggle(text, iconName, schema, key, on, off) {
    const settings = new Gio.Settings({schema_id: schema});
    const button = textButton(text, () => {
        const isOn = on === true ? settings.get_boolean(key) : settings.get_string(key) === on;
        if (on === true)
            settings.set_boolean(key, !isOn);
        else
            settings.set_string(key, isOn ? off : on);
    }, 'islet-toggle', iconName);
    button.x_expand = true;
    const sync = () => {
        const isOn = on === true ? settings.get_boolean(key) : settings.get_string(key) === on;
        if (isOn)
            button.add_style_pseudo_class('checked');
        else
            button.remove_style_pseudo_class('checked');
    };
    settings.connectObject(`changed::${key}`, sync, button);
    button.connect('destroy', () => settings.disconnectObject(button));
    sync();
    return button;
}

export class ControlsTab {
    constructor({settings, pickColor}) {
        this.id = 'controls';
        this.title = _('Controls');
        this.icon = 'islet:sliders';
        this._settings = settings;
        this._format = 'hex';

        this.actor = new St.BoxLayout({style_class: 'islet-controls', x_expand: true, y_expand: true});

        const left = new St.BoxLayout({...vertical(), x_expand: true, style_class: 'islet-controls-left'});
        this._volume = new VolumeControl();
        this._brightness = new BrightnessControl();
        this._keyboard = new KeyboardControl();
        left.add_child(this._volume.actor);
        left.add_child(this._brightness.actor);
        left.add_child(this._keyboard.actor);

        const toggles = new St.BoxLayout({style_class: 'islet-toggles', x_expand: true});
        toggles.add_child(settingToggle(_('Dark Style'), 'weather-clear-night-symbolic',
            'org.gnome.desktop.interface', 'color-scheme', 'prefer-dark', 'default'));
        toggles.add_child(settingToggle(_('Night Light'), 'night-light-symbolic',
            'org.gnome.settings-daemon.plugins.color', 'night-light-enabled', true));
        left.add_child(toggles);
        this.actor.add_child(left);

        this.actor.add_child(new St.Widget({style_class: 'islet-separator'}));

        // Eyedropper.
        const right = new St.BoxLayout({...vertical(), style_class: 'islet-eyedropper', y_expand: true});
        const pickRow = new St.BoxLayout({x_expand: true});
        this._swatch = new St.Button({style_class: 'islet-swatch-large', accessible_name: _('Copy colour')});
        this._swatch.connect('clicked', () => this._copy(this._colors[0]));
        pickRow.add_child(this._swatch);
        const pickText = new St.BoxLayout({...vertical(), x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._code = label('', 'islet-color-code');
        pickText.add_child(this._code);
        const formats = new St.BoxLayout({style_class: 'islet-formats'});
        this._formatButtons = {};
        for (const [id, name] of [['hex', 'HEX'], ['rgb', 'RGB'], ['hsl', 'HSL']]) {
            const b = textButton(name, () => {
                this._format = id;
                this._sync();
            }, 'islet-format');
            this._formatButtons[id] = b;
            formats.add_child(b);
        }
        pickText.add_child(formats);
        pickRow.add_child(pickText);
        right.add_child(pickRow);
        const pick = textButton(_('Pick a Colour'), () => pickColor(), 'islet-button islet-accent-button', 'color-select-symbolic');
        pick.x_expand = true;
        right.add_child(pick);
        this._history = new St.BoxLayout({style_class: 'islet-history'});
        right.add_child(this._history);
        this.actor.add_child(right);

        settings.connectObject('changed::color-history', () => this._sync(), this);
        this._sync();
    }

    get _colors() {
        return this._settings.get_strv('color-history')
            .map(h => h.match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i))
            .filter(Boolean)
            .map(m => [1, 2, 3].map(i => parseInt(m[i], 16)));
    }

    formatted(rgb) {
        if (this._format === 'rgb')
            return rgbString(rgb);
        if (this._format === 'hsl')
            return hslString(rgb);
        return hex(rgb);
    }

    _copy(rgb) {
        if (!rgb)
            return;
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, this.formatted(rgb));
        this.onCopied?.(rgb, this.formatted(rgb));
    }

    _sync() {
        const colors = this._colors;
        const first = colors[0];
        this._swatch.set_style(first ? `background-color: ${hex(first)};` : null);
        this._code.text = first ? this.formatted(first) : _('No colour yet');
        for (const [id, b] of Object.entries(this._formatButtons)) {
            if (id === this._format)
                b.add_style_pseudo_class('checked');
            else
                b.remove_style_pseudo_class('checked');
        }
        this._history.destroy_all_children();
        for (const rgb of colors.slice(1, 8)) {
            const b = new St.Button({style_class: 'islet-swatch', accessible_name: hex(rgb)});
            b.set_style(`background-color: ${hex(rgb)};`);
            b.connect('clicked', () => this._copy(rgb));
            this._history.add_child(b);
        }
    }

    onShow() {
        this._volume.sync();
        this._brightness.sync();
        this._keyboard.sync();
    }

    destroy() {
        this._settings.disconnectObject(this);
        this._volume.destroy();
        this._brightness.destroy();
        this._keyboard.destroy();
    }
}
