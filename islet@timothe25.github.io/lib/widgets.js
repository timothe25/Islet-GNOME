// SPDX-License-Identifier: MIT
// Small building blocks shared by the island's views.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Meta from 'gi://Meta';
import St from 'gi://St';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

let iconsDir = null;
let useOrientation = null;

/**
 * Constructor parameters for a vertical St.BoxLayout: GNOME 48 replaced the
 * `vertical` property with `orientation`, and GNOME 51 removed `vertical`.
 */
export function vertical() {
    if (useOrientation === null) {
        const probe = new St.BoxLayout();
        useOrientation = 'orientation' in probe;
        probe.destroy();
    }
    return useOrientation ? {orientation: Clutter.Orientation.VERTICAL} : {vertical: true};
}

export function setIconsDir(path) {
    iconsDir = path;
}

/**
 * A hand pointer over something clickable. GNOME 50 moved cursors from the
 * display to each actor.
 */
export function setPointerCursor(actor, on) {
    // GNOME 50+: per actor.
    if (actor.set_cursor_type && Clutter.CursorType?.POINTER !== undefined) {
        actor.set_cursor_type(on ? Clutter.CursorType.POINTER : Clutter.CursorType.INHERIT);
        return;
    }
    // GNOME 46–49: for the whole display, and the name changed in 48. An invalid
    // cursor makes mutter abort: never pass one that this version lacks.
    const pointer = Meta.Cursor?.POINTER ?? Meta.Cursor?.POINTING_HAND;
    const normal = Meta.Cursor?.DEFAULT;
    if (pointer === undefined || normal === undefined || !global.display.set_cursor)
        return;
    global.display.set_cursor(on ? pointer : normal);
}

/** One of Islet's own symbolic icons, recoloured like system ones. */
export function isletIcon(name) {
    return Gio.FileIcon.new(Gio.File.new_for_path(`${iconsDir}/${name}-symbolic.svg`));
}

/** A themed icon name, or Islet's own when prefixed with "islet:". */
export function gicon(name) {
    if (name instanceof Gio.Icon)
        return name;
    if (name.startsWith('islet:'))
        return isletIcon(name.slice(6));
    return Gio.ThemedIcon.new(name);
}

export function icon(name, size = 16, styleClass = '') {
    return new St.Icon({gicon: gicon(name), icon_size: size, style_class: styleClass});
}

export function label(text, styleClass = '', params = {}) {
    const l = new St.Label({text, style_class: styleClass, y_align: Clutter.ActorAlign.CENTER, ...params});
    l.clutter_text.ellipsize = 3; // Pango.EllipsizeMode.END
    return l;
}

/** A round icon button. */
export function iconButton(name, tooltip, onClick, styleClass = 'islet-icon-button', size = 16) {
    const button = new St.Button({
        style_class: styleClass,
        child: icon(name, size),
        can_focus: true,
        accessible_name: tooltip,
        y_align: Clutter.ActorAlign.CENTER,
    });
    button.connect('clicked', () => onClick(button));
    return button;
}

/** A pill-shaped text button. */
export function textButton(text, onClick, styleClass = 'islet-button', iconName = null) {
    const box = new St.BoxLayout({style_class: 'islet-button-box', x_align: Clutter.ActorAlign.CENTER});
    if (iconName)
        box.add_child(icon(iconName, 14));
    box.add_child(new St.Label({text, y_align: Clutter.ActorAlign.CENTER}));
    const button = new St.Button({style_class: styleClass, child: box, can_focus: true});
    button.connect('clicked', () => onClick(button));
    return button;
}

/** Shows `file` as a rounded image, or a placeholder icon. */
export const Artwork = GObject.registerClass(
class IsletArtwork extends St.Bin {
    _init(size, radius, placeholder = 'audio-x-generic-symbolic') {
        super._init({style_class: 'islet-artwork', width: size, height: size});
        this._size = size;
        this._radius = radius;
        this._placeholder = placeholder;
        this._uri = null;
        this.setFile(null);
    }

    setFile(file) {
        const uri = file?.get_uri() ?? null;
        if (uri === this._uri && this._uri !== null)
            return;
        this._uri = uri;
        if (uri) {
            // background-image keeps the rounded corners St draws for the widget.
            this.set_child(null);
            this.set_style(`border-radius: ${this._radius}px; background-image: url("${uri}"); background-size: cover;`);
        } else {
            this.set_style(`border-radius: ${this._radius}px;`);
            this.set_child(new St.Icon({
                gicon: gicon(this._placeholder),
                icon_size: Math.round(this._size * 0.5),
                style_class: 'islet-artwork-placeholder',
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }
    }
});

/**
 * Four bars that dance while music plays. A timeline bound to the bars runs on
 * the compositor's frame clock: it pauses by itself while they are off screen
 * and resumes as soon as they show again, so they never freeze mid-song.
 */
export const Equalizer = GObject.registerClass(
class IsletEqualizer extends St.BoxLayout {
    _init(height = 14, color = null) {
        super._init({style_class: 'islet-equalizer', y_align: Clutter.ActorAlign.CENTER});
        this._bars = [];
        this._playing = false;
        this._level = 0.3; // eased between still and dancing
        for (let i = 0; i < 4; i++) {
            const bar = new St.Widget({
                style_class: 'islet-equalizer-bar',
                width: 3,
                height,
                y_align: Clutter.ActorAlign.CENTER,
                pivot_point: new Graphene.Point({x: 0.5, y: 0.5}),
            });
            bar.scale_y = 0.3;
            this._bars.push(bar);
            this.add_child(bar);
        }
        this.setColor(color);
        // Each bar mixes two waves of its own: never in step, never repeating soon.
        this._waves = [[2.1, 3.7, 0.0], [2.9, 1.7, 1.3], [1.6, 4.3, 2.4], [2.5, 3.1, 0.7]];
        this._timeline = new Clutter.Timeline({actor: this, duration: 1000, repeat_count: -1});
        this._timeline.connect('new-frame', () => this._frame());
        this._start = GLib.get_monotonic_time();
        this.connect('destroy', () => {
            this._timeline.stop();
            this._timeline = null;
        });
    }

    setColor(css) {
        for (const bar of this._bars)
            bar.set_style(css ? `background-color: ${css};` : null);
    }

    get playing() {
        return this._playing;
    }

    set playing(playing) {
        playing = Boolean(playing);
        if (this._playing === playing && this._timeline?.is_playing())
            return;
        this._playing = playing;
        if (!this._timeline)
            return;
        // Also runs after a stop, to settle the bars softly.
        if (!this._timeline.is_playing())
            this._timeline.start();
    }

    _frame() {
        const t = (GLib.get_monotonic_time() - this._start) / 1e6;
        const animate = St.Settings.get().enable_animations;
        // Ease the overall movement in and out instead of jumping.
        const goal = this._playing && animate ? 1 : 0;
        this._level += (goal - this._level) * 0.12;
        this._bars.forEach((bar, i) => {
            const [a, b, phase] = this._waves[i];
            const wave = 0.5 + 0.3 * Math.sin(t * a * Math.PI + phase) + 0.2 * Math.sin(t * b * Math.PI + phase * 1.7);
            const still = this._playing ? 0.5 : 0.3;
            bar.scale_y = still + (Math.max(0.18, Math.min(1, wave)) - still) * this._level;
        });
        if (!this._playing && this._level < 0.01)
            this._timeline.stop();
    }
});

/** A progress ring drawn with Cairo (timer). */
export const Ring = GObject.registerClass(
class IsletRing extends St.DrawingArea {
    _init(size, lineWidth = 2.5) {
        super._init({width: size, height: size, style_class: 'islet-ring', y_align: Clutter.ActorAlign.CENTER});
        this._progress = 0;
        this._lineWidth = lineWidth;
        this._color = [255, 159, 10];
    }

    set progress(value) {
        this._progress = Math.max(0, Math.min(1, value));
        this.queue_repaint();
    }

    setColor(rgb) {
        this._color = rgb;
        this.queue_repaint();
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [w, h] = this.get_surface_size();
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const lw = this._lineWidth * scale;
        const r = Math.min(w, h) / 2 - lw / 2;
        const [red, green, blue] = this._color.map(c => c / 255);
        cr.setLineWidth(lw);
        cr.setSourceRGBA(red, green, blue, 0.25);
        cr.arc(w / 2, h / 2, r, 0, 2 * Math.PI);
        cr.stroke();
        cr.setSourceRGBA(red, green, blue, 1);
        cr.setLineCap(1); // ROUND
        const start = -Math.PI / 2;
        const remaining = 1 - this._progress;
        if (remaining > 0.001) {
            cr.arc(w / 2, h / 2, r, start, start + remaining * 2 * Math.PI);
            cr.stroke();
        }
        cr.$dispose();
    }
});

/** A thin level bar (volume, brightness). */
export const LevelBar = GObject.registerClass(
class IsletLevelBar extends St.Widget {
    _init(width = 64) {
        super._init({style_class: 'islet-level', width, y_align: Clutter.ActorAlign.CENTER, layout_manager: new Clutter.BinLayout()});
        this._fill = new St.Widget({style_class: 'islet-level-fill', x_align: Clutter.ActorAlign.START, y_expand: true});
        this.add_child(this._fill);
        this._width = width;
        this._value = 0;
    }

    setColor(css) {
        this._fill.set_style(`background-color: ${css};`);
    }

    set value(v) {
        this._value = Math.max(0, Math.min(1, v));
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const target = Math.round(this._width * scale * Math.min(1, this._value));
        // Reading the width of an actor off stage would ask St for its style.
        if (this._target === target)
            return;
        this._target = target;
        this._fill.remove_all_transitions();
        if (this._fill.mapped)
            this._fill.ease({width: target, duration: 120, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        else
            this._fill.width = target;
    }

    get value() {
        return this._value;
    }
});

/** Pango markup for simple Markdown: bold, italic, inline code, links, bullets, code blocks. */
export function markdownToMarkup(text) {
    const escape = s => GLib.markup_escape_text(s, -1);
    const lines = text.split('\n');
    const out = [];
    let inCode = false;
    for (const raw of lines) {
        if (/^\s*```/.test(raw)) {
            inCode = !inCode;
            continue;
        }
        if (inCode) {
            out.push(`<tt>${escape(raw)}</tt>`);
            continue;
        }
        let line = escape(raw);
        line = line.replace(/^(\s*)[-*] /, '$1• ');
        line = line.replace(/^#{1,6}\s+(.*)$/, '<b>$1</b>');
        line = line.replace(/`([^`]+)`/g, '<tt>$1</tt>');
        line = line.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
        line = line.replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
        line = line.replace(/(^|[\s(])_([^_\s][^_]*)_/g, '$1<i>$2</i>');
        line = line.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<u>$1</u>');
        out.push(line);
    }
    return out.join('\n');
}

/** "il y a 3 min" style relative time. */
export function relativeTime(datetime, _) {
    if (!datetime)
        return '';
    const now = GLib.DateTime.new_now_local();
    const seconds = Math.floor(now.difference(datetime) / 1e6);
    if (seconds < 60)
        return _('now');
    if (seconds < 3600)
        return _('%d min ago').format(Math.floor(seconds / 60));
    if (seconds < 86400)
        return datetime.format('%R');
    return datetime.format('%e %b').trim();
}

/** Opens a file or URI with the default app. */
export function openUri(uri) {
    try {
        Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
    } catch (e) {
        console.warn(`Islet: could not open ${uri}: ${e.message}`);
    }
}

/** The first St.Icon and St.Label inside a button. */
function buttonParts(button) {
    let icon = null, text = null;
    const visit = actor => {
        if (!actor)
            return;
        if (!icon && actor instanceof St.Icon)
            icon = actor;
        else if (!text && actor instanceof St.Label)
            text = actor;
        for (let c = actor.get_first_child?.(); c; c = c.get_next_sibling())
            visit(c);
    };
    visit(button.get_child?.() ?? button);
    return {icon, text};
}

/**
 * Confirms a copy on the button that did it: a soft pop, a green check (and
 * "Copied" for a text button), then back to normal.
 *
 * @param {St.Widget} button - the button that copied
 */
export function flashCopied(button) {
    if (!button || !button.get_stage())
        return;
    const {icon, text} = buttonParts(button);
    if (!button._copied) {
        button._copied = {gicon: icon?.gicon ?? null, text: text?.text ?? null};
        button.connect('destroy', () => {
            if (button._copied?.timeout)
                GLib.source_remove(button._copied.timeout);
        });
    }
    const saved = button._copied;
    if (saved.timeout)
        GLib.source_remove(saved.timeout);
    if (icon)
        icon.gicon = Gio.ThemedIcon.new('object-select-symbolic');
    if (text)
        text.text = _('Copied');
    button.add_style_class_name('islet-copied');
    button.set_pivot_point(0.5, 0.5);
    button.remove_transition('scale-x');
    button.remove_transition('scale-y');
    if (St.Settings.get().enable_animations) {
        button.set_scale(0.8, 0.8);
        button.ease({scale_x: 1, scale_y: 1, duration: 420, mode: Clutter.AnimationMode.EASE_OUT_BACK});
    }
    saved.timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1400, () => {
        saved.timeout = 0;
        const restore = () => {
            if (icon && saved.gicon)
                icon.gicon = saved.gicon;
            if (text && saved.text !== null)
                text.text = saved.text;
            button.remove_style_class_name('islet-copied');
        };
        const part = icon ?? text;
        if (part && St.Settings.get().enable_animations) {
            part.ease({opacity: 0, duration: 120, mode: Clutter.AnimationMode.EASE_IN_QUAD, onStopped: () => {
                restore();
                part.ease({opacity: 255, duration: 180, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            }});
        } else {
            restore();
        }
        return GLib.SOURCE_REMOVE;
    });
}

/** Copies text to the clipboard and confirms it on `button`. */
export function copyText(text, button = null) {
    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
    flashCopied(button);
}
