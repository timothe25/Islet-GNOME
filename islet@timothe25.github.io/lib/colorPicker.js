// SPDX-License-Identifier: MIT
// Eyedropper: pick any pixel on screen, like GNOME's own colour picker, with a
// live swatch next to the pointer.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// GNOME's screenshot module does the same; harmless if already done.
Gio._promisify(Shell.Screenshot.prototype, 'pick_color');

function channel(color, name) {
    const value = color[name];
    if (typeof value === 'number')
        return value <= 1 && !Number.isInteger(value) ? Math.round(value * 255) : value;
    const getter = color[`get_${name}_byte`] ?? color[`get_${name}`];
    const v = getter?.call(color) ?? 0;
    return v <= 1 && !Number.isInteger(v) ? Math.round(v * 255) : v;
}

export function hex([r, g, b]) {
    return `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

export function rgbString([r, g, b]) {
    return `rgb(${r}, ${g}, ${b})`;
}

export function hslString([r, g, b]) {
    const [rr, gg, bb] = [r / 255, g / 255, b / 255];
    const max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb);
    const l = (max + min) / 2;
    let h = 0, s = 0;
    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        if (max === rr)
            h = (gg - bb) / d + (gg < bb ? 6 : 0);
        else if (max === gg)
            h = (bb - rr) / d + 2;
        else
            h = (rr - gg) / d + 4;
        h *= 60;
    }
    return `hsl(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
}

/**
 * Covers the screen, follows the pointer and resolves with [r, g, b] on click,
 * or null on Escape / right click.
 */
export function pickColor() {
    return new Promise(resolve => {
        const screenshot = new Shell.Screenshot();
        const cover = new St.Widget({reactive: true, can_focus: true, x: 0, y: 0,
            width: global.stage.width, height: global.stage.height, style_class: 'islet-picker-cover'});
        const swatch = new St.Widget({style_class: 'islet-picker-swatch', visible: false});
        cover.add_child(swatch);
        Main.layoutManager.addTopChrome(cover);
        const grab = Main.pushModal(cover, {actionMode: Shell.ActionMode.POPUP});
        global.display.set_cursor(Meta.Cursor.CROSSHAIR);
        let current = null;
        let busy = false;
        let done = false;

        const finish = result => {
            if (done)
                return;
            done = true;
            global.display.set_cursor(Meta.Cursor.DEFAULT);
            Main.popModal(grab);
            cover.destroy();
            resolve(result);
        };

        const sample = async (x, y) => {
            if (busy)
                return;
            busy = true;
            try {
                const [color] = await screenshot.pick_color(x, y);
                if (!done && color) {
                    current = ['red', 'green', 'blue'].map(c => channel(color, c));
                    swatch.set_style(`background-color: ${hex(current)};`);
                    swatch.set_position(x + 18, y + 18);
                    swatch.show();
                }
            } catch (e) {
                console.warn(`Islet: pick failed: ${e.message}`);
            }
            busy = false;
        };

        cover.connect('motion-event', (_a, event) => {
            const [x, y] = event.get_coords();
            sample(Math.round(x), Math.round(y));
            return Clutter.EVENT_STOP;
        });
        cover.connect('button-release-event', async (_a, event) => {
            if (event.get_button() !== 1) {
                finish(null);
                return Clutter.EVENT_STOP;
            }
            const [x, y] = event.get_coords();
            busy = false;
            await sample(Math.round(x), Math.round(y));
            finish(current);
            return Clutter.EVENT_STOP;
        });
        cover.connect('key-press-event', (_a, event) => {
            if (event.get_key_symbol() === Clutter.KEY_Escape)
                finish(null);
            return Clutter.EVENT_STOP;
        });
        cover.grab_key_focus();
        const [px, py] = global.get_pointer();
        sample(px, py);
    });
}
