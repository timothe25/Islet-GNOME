// SPDX-License-Identifier: MIT
// Eyedropper: GNOME's own colour picker, and colour formats.

import Shell from 'gi://Shell';
import {PickPixel} from 'resource:///org/gnome/shell/ui/screenshot.js';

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
 * GNOME's own colour picker (the one the screenshot portal uses): a magnified
 * preview follows the pointer, a click picks, Escape cancels. Resolves with
 * [r, g, b], or null when cancelled.
 */
export async function pickColor() {
    const picker = new PickPixel(new Shell.Screenshot());
    let color = null;
    try {
        color = await picker.pickAsync();
    } catch {
        // Cancelled (Escape, right click).
        return null;
    }
    if (!color)
        return null;
    return ['red', 'green', 'blue'].map(c => channel(color, c));
}
