// SPDX-License-Identifier: MIT
// The eyedropper panel, shared by the Controls and Capture tabs: the colour,
// its code in the chosen format, the picker button and the recent colours.

import Clutter from 'gi://Clutter';
import St from 'gi://St';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {hex, hslString, rgbString} from './colorPicker.js';
import {copyText, flashCopied, label, textButton, vertical} from './widgets.js';

/** The colour in the format the user chose (shared setting). */
export function formatColor(rgb, format) {
    if (format === 'rgb')
        return rgbString(rgb);
    if (format === 'hsl')
        return hslString(rgb);
    return hex(rgb);
}

export function parseHistory(settings) {
    return settings.get_strv('color-history')
        .map(h => h.match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i))
        .filter(Boolean)
        .map(m => [1, 2, 3].map(i => parseInt(m[i], 16)));
}

export class EyedropperPanel {
    constructor({settings, pickColor, compact = false}) {
        this._settings = settings;
        this.actor = new St.BoxLayout({...vertical(), style_class: `islet-eyedropper${compact ? ' islet-eyedropper-compact' : ''}`,
            x_expand: compact, y_expand: true});

        const top = new St.BoxLayout({style_class: 'islet-eyedropper-top', x_expand: true});
        // The colour itself: a click copies it.
        this._swatch = new St.Button({style_class: 'islet-swatch-large', accessible_name: _('Copy colour'), can_focus: true});
        this._swatch.set_child(new St.Icon({icon_name: 'edit-copy-symbolic', icon_size: 16, style_class: 'islet-swatch-icon', opacity: 0,
            x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER}));
        this._swatch.connect('clicked', () => this._copyCurrent(this._swatch));
        this._swatch.connect('notify::hover', () => {
            this._swatch.child.ease({opacity: this._swatch.hover ? 255 : 0, duration: 150, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        });
        top.add_child(this._swatch);

        const text = new St.BoxLayout({...vertical(), x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        // The code: a click copies it too.
        this._code = new St.Button({style_class: 'islet-color-code-button', x_align: Clutter.ActorAlign.START,
            child: label('', 'islet-color-code'), accessible_name: _('Copy colour'), can_focus: true});
        this._code.connect('clicked', () => this._copyCurrent(this._code));
        text.add_child(this._code);
        const formats = new St.BoxLayout({style_class: 'islet-formats'});
        this._formatButtons = {};
        for (const [id, name] of [['hex', 'HEX'], ['rgb', 'RGB'], ['hsl', 'HSL']]) {
            const b = textButton(name, () => settings.set_string('color-format', id), 'islet-format');
            this._formatButtons[id] = b;
            formats.add_child(b);
        }
        text.add_child(formats);
        top.add_child(text);
        this.actor.add_child(top);

        const pick = textButton(_('Pick a Colour'), () => pickColor(), 'islet-button islet-accent-button', 'color-select-symbolic');
        pick.x_expand = true;
        this.actor.add_child(pick);

        this._history = new St.BoxLayout({style_class: 'islet-history'});
        this.actor.add_child(this._history);

        settings.connectObject('changed::color-history', () => this.sync(),
            'changed::color-format', () => this.sync(), this.actor);
        this.actor.connect('destroy', () => settings.disconnectObject(this.actor));
        this.sync();
    }

    get format() {
        return this._settings.get_string('color-format');
    }

    _copyCurrent(button) {
        const rgb = parseHistory(this._settings)[0];
        if (rgb)
            copyText(formatColor(rgb, this.format), button);
    }

    /** A recent colour: it becomes the current one, and is copied. */
    _choose(rgb, button) {
        const code = hex(rgb);
        const history = this._settings.get_strv('color-history').filter(h => h.toUpperCase() !== code);
        copyText(formatColor(rgb, this.format));
        this._settings.set_strv('color-history', [code, ...history].slice(0, 12));
        // The list was rebuilt: confirm on the large swatch, where the colour went.
        flashCopied(this._swatch);
    }

    sync() {
        const colors = parseHistory(this._settings);
        const first = colors[0];
        this._swatch.set_style(first ? `background-color: ${hex(first)};` : null);
        this._swatch.reactive = Boolean(first);
        this._code.child.text = first ? formatColor(first, this.format) : _('No colour yet');
        this._code.reactive = Boolean(first);
        for (const [id, b] of Object.entries(this._formatButtons)) {
            if (id === this.format)
                b.add_style_pseudo_class('checked');
            else
                b.remove_style_pseudo_class('checked');
        }
        this._history.destroy_all_children();
        for (const rgb of colors.slice(1, 8)) {
            const b = new St.Button({style_class: 'islet-swatch', accessible_name: hex(rgb), can_focus: true});
            b.set_style(`background-color: ${hex(rgb)};`);
            b.set_pivot_point(0.5, 0.5);
            b.connect('clicked', () => this._choose(rgb, b));
            b.connect('notify::hover', () => b.ease({scale_x: b.hover ? 1.18 : 1, scale_y: b.hover ? 1.18 : 1,
                duration: 200, mode: Clutter.AnimationMode.EASE_OUT_QUINT}));
            this._history.add_child(b);
        }
        this._history.visible = colors.length > 1;
    }
}
