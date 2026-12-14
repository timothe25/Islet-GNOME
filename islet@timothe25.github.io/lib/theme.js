// SPDX-License-Identifier: MIT
// Light/dark and accent colour, following GNOME unless the user chose otherwise.

import Gio from 'gi://Gio';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

/** GNOME's accent colours (libadwaita palette), plus Islet's own default. */
export const Accents = {
    blue: [53, 132, 228],
    teal: [33, 144, 164],
    green: [58, 148, 74],
    yellow: [200, 136, 0],
    orange: [237, 91, 0],
    red: [230, 45, 66],
    pink: [213, 97, 153],
    purple: [145, 65, 172],
    slate: [111, 131, 150],
};

export const Palette = {
    // The closed island is always black, like the camera housing it imitates.
    pill: [0, 0, 0, 1],
    dark: {bg: [18, 18, 20, 1], fg: [255, 255, 255, 1]},
    light: {bg: [250, 250, 251, 1], fg: [20, 20, 22, 1]},
};

export class Theme extends EventEmitter {
    constructor(settings) {
        super();
        this._settings = settings;
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._hasAccentKey = this._interface.settings_schema.has_key('accent-color');
        this._artwork = null;
        this._interface.connectObject('changed', (_s, key) => {
            if (key === 'color-scheme' || key === 'accent-color')
                this.emit('changed');
        }, this);
        this._settings.connectObject('changed', (_s, key) => {
            if (['theme', 'accent', 'island-size', 'animation-speed', 'material'].includes(key))
                this.emit('changed');
        }, this);
    }

    get dark() {
        const choice = this._settings.get_string('theme');
        if (choice === 'dark')
            return true;
        if (choice === 'light')
            return false;
        return this._interface.get_string('color-scheme') !== 'prefer-light';
    }

    /** Liquid Glass instead of the opaque material. */
    get glass() {
        return this._settings.get_string('material') === 'glass';
    }

    get colors() {
        return this.dark ? Palette.dark : Palette.light;
    }

    /** The artwork's colour, used when the accent follows the music. */
    set artworkColor(rgb) {
        const same = rgb && this._artwork && rgb.every((v, i) => v === this._artwork[i]);
        if (same || (!rgb && !this._artwork))
            return;
        this._artwork = rgb;
        if (this._settings.get_string('accent') === 'artwork')
            this.emit('changed');
    }

    /** [r, g, b] */
    get accent() {
        const choice = this._settings.get_string('accent');
        if (choice === 'artwork' && this._artwork)
            return this._artwork;
        if (Accents[choice])
            return Accents[choice];
        if (this._hasAccentKey)
            return Accents[this._interface.get_string('accent-color')] ?? Accents.blue;
        return Accents.blue;
    }

    get accentCss() {
        const [r, g, b] = this.accent;
        return `rgb(${r},${g},${b})`;
    }

    /** Open island size: [width, height] in logical pixels. */
    get openSize() {
        switch (this._settings.get_string('island-size')) {
        case 'compact': return [560, 268];
        case 'large': return [760, 340];
        default: return [660, 300];
        }
    }

    get springPreset() {
        return this._settings.get_string('animation-speed');
    }

    destroy() {
        this._interface.disconnectObject(this);
        this._settings.disconnectObject(this);
        this._interface = null;
    }
}

/**
 * Average colour of an image, brightened enough to read as an accent on black.
 *
 * @param {GdkPixbuf.Pixbuf} pixbuf - the image
 * @returns {number[]|null} [r, g, b]
 */
export function accentFromPixbuf(pixbuf) {
    if (!pixbuf)
        return null;
    const small = pixbuf.scale_simple(12, 12, 2 /* BILINEAR */);
    if (!small)
        return null;
    const pixels = small.get_pixels();
    const stride = small.get_rowstride();
    const channels = small.get_n_channels();
    // Weight saturated pixels more: a grey border shouldn't win over the subject.
    let r = 0, g = 0, b = 0, total = 0;
    for (let y = 0; y < 12; y++) {
        for (let x = 0; x < 12; x++) {
            const i = y * stride + x * channels;
            const [pr, pg, pb] = [pixels[i], pixels[i + 1], pixels[i + 2]];
            const max = Math.max(pr, pg, pb), min = Math.min(pr, pg, pb);
            const weight = 0.15 + (max - min) / 255;
            r += pr * weight;
            g += pg * weight;
            b += pb * weight;
            total += weight;
        }
    }
    let rgb = [r / total, g / total, b / total];
    // Lift dark colours so they stay visible on the black island.
    const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    if (luma < 110) {
        const k = (110 - luma) / 255;
        rgb = rgb.map(v => v + (255 - v) * k);
    }
    return rgb.map(v => Math.round(Math.min(255, v)));
}
