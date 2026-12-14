// SPDX-License-Identifier: MIT
// The island: a black pill born from GNOME's clock that widens for live
// activities, drops a banner for events, and opens into a panel.
//
// States:
//   idle    – invisible; GNOME's own clock shows through, untouched.
//   compact – the pill around the clock, with something on each side.
//   banner  – a taller card under the clock (notification, new song…).
//   open    – the full panel with tabs; modal like a GNOME menu.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Shell from 'gi://Shell';
import Mtk from 'gi://Mtk';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Spring, Presets, mixColor, cssColor} from './spring.js';
import {Glass} from './glass.js';
import {Palette} from './theme.js';
import {setPointerCursor} from './widgets.js';

export const State = {IDLE: 'idle', COMPACT: 'compact', BANNER: 'banner', OPEN: 'open'};

const OPEN_RADIUS = 26;
const BANNER_RADIUS = 24;

export const Island = GObject.registerClass({
    Signals: {
        'activate': {param_types: [GObject.TYPE_INT]}, // mouse button
        'closed': {},
        'opened': {},
        'scroll': {param_types: [GObject.TYPE_INT]}, // Clutter.ScrollDirection
    },
}, class IsletIsland extends St.Widget {
    _init(theme) {
        super._init({
            name: 'isletIsland',
            style_class: 'islet-island',
            reactive: true,
            track_hover: true,
            clip_to_allocation: true,
            layout_manager: new Clutter.FixedLayout(),
            accessible_name: 'Islet',
        });
        this._theme = theme;
        this._state = State.IDLE;
        this._compact = null;
        this._banner = null;
        this._bannerSize = [0, 0];
        this._openExtra = 0;
        this._grab = null;
        this._peek = false;
        this._layerTargets = {};
        // Hover grows the island downward, from the top bar.
        this.pivot_point = new Graphene.Point({x: 0.5, y: 0});

        this._dateMenu = Main.panel.statusArea.dateMenu;
        this._clock = this._dateMenu?._clockDisplay ?? null;

        // Behind the island: a soft shadow under the open panel.
        this._shadow = new St.Widget({style_class: 'islet-shadow', opacity: 0, visible: false});

        // The shape is drawn by its own childless widget: restyling it on every
        // frame of an animation then costs nothing to the content above.
        this._bg = new St.Widget({style_class: 'islet-bg'});
        // Liquid Glass (optional): the slab under the shape, morphing with it.
        this._glass = new Glass();
        this.add_child(this._glass.actor);
        this.add_child(this._bg);

        // Layers, cross-faded between states.
        this._compactLayer = new St.BoxLayout({style_class: 'islet-compact', opacity: 0, visible: false});
        this._leftBin = new St.Bin({style_class: 'islet-compact-side', x_expand: true, x_align: Clutter.ActorAlign.START});
        this._clockLabel = new St.Label({style_class: 'islet-clock', y_align: Clutter.ActorAlign.CENTER});
        this._rightBin = new St.Bin({style_class: 'islet-compact-side', x_expand: true, x_align: Clutter.ActorAlign.END});
        this._compactLayer.add_child(this._leftBin);
        this._compactLayer.add_child(this._clockLabel);
        this._compactLayer.add_child(this._rightBin);
        this._bannerLayer = new St.Bin({style_class: 'islet-banner', opacity: 0, visible: false});
        this._openLayer = new St.Bin({style_class: 'islet-open', opacity: 0, visible: false,
            pivot_point: new Graphene.Point({x: 0.5, y: 0})});
        for (const layer of [this._compactLayer, this._bannerLayer, this._openLayer])
            this.add_child(layer);

        // g: how much of the island is glass (0 for the black pill, 1 open or as a banner).
        this._spring = new Spring(this, {x: 0, y: 0, w: 0, h: 0, r: 0, a: 0, o: 0, g: 0}, v => this._apply(v));

        // One chrome actor holds the island, its shadow and, while open, a
        // transparent catcher under it: a click anywhere else closes the island.
        this._root = new St.Widget({name: 'isletRoot', layout_manager: new Clutter.FixedLayout()});
        this._catcher = new St.Widget({reactive: true, visible: false});
        this._catcher.connect('button-press-event', () => {
            this.close();
            return Clutter.EVENT_STOP;
        });
        this._catcher.connect('touch-event', (_a, event) => {
            if (event.type() === Clutter.EventType.TOUCH_BEGIN)
                this.close();
            return Clutter.EVENT_STOP;
        });
        this._catcher.connect('scroll-event', () => Clutter.EVENT_STOP);
        this._root.add_child(this._catcher);
        this._root.add_child(this._shadow);
        this._root.add_child(this);
        Main.layoutManager.addTopChrome(this._root, {trackFullscreen: true});

        if (this._clock) {
            this._clockLabel.text = this._clock.text;
            this._clock.connectObject('notify::text', () => {
                this._clockLabel.text = this._clock.text;
                if (this._state === State.IDLE || this._state === State.COMPACT)
                    this._retarget();
            }, this);
            this._dateMenu.connectObject('notify::allocation', () => this._retargetSoon(), this);
        }
        Main.layoutManager.connectObject('monitors-changed', () => this._retargetSoon(), this);
        St.ThemeContext.get_for_stage(global.stage).connectObject('notify::scale-factor', () => this._retargetSoon(), this);
        this._glassOn = theme.glass && this._glass.available;
        theme.connectObject('changed', () => {
            this._glassOn = theme.glass && this._glass.available;
            this._syncGlassRefresh();
            this._syncLight();
            this._retarget();
        }, this);
        this._syncLight();
        Main.overview.connectObject('showing', () => this.close(), this);
        global.display.connectObject('in-fullscreen-changed', () => this._retargetSoon(), this);

        this.connect('notify::hover', () => this._onHover());
        this.connect('enter-event', () => {
            if (this.debug)
                console.log(`Islet selftest: enter-event (hover ${this.hover})`);
            return Clutter.EVENT_PROPAGATE;
        });
        this.connect('destroy', () => this._onDestroy());
        this._retargetSoon();
    }

    get state() {
        return this._state;
    }

    get scale() {
        return St.ThemeContext.get_for_stage(global.stage).scale_factor;
    }

    // MARK: Geometry

    /** The clock's highlight (the pill GNOME draws on hover), in stage coordinates. */
    _clockRect() {
        const clock = this._clock;
        if (!clock || !clock.mapped) {
            const monitor = Main.layoutManager.primaryMonitor;
            const h = Math.round(Main.panel.height * 0.8);
            const w = Math.round(80 * this.scale);
            return {x: monitor.x + (monitor.width - w) / 2, y: monitor.y + (Main.panel.height - h) / 2, w, h};
        }
        const [x, y] = clock.get_transformed_position();
        const [w, h] = clock.get_transformed_size();
        const node = clock.get_theme_node();
        const left = node.get_border_width(St.Side.LEFT);
        const top = node.get_border_width(St.Side.TOP);
        const right = node.get_border_width(St.Side.RIGHT);
        const bottom = node.get_border_width(St.Side.BOTTOM);
        return {x: x + left, y: y + top, w: w - left - right, h: h - top - bottom};
    }

    /** Width of the compact pill: the clock plus each side's content. */
    _compactWidth(clock) {
        const s = this.scale;
        const side = bin => {
            const child = bin.get_child();
            if (!child)
                return 0;
            const [, natural] = child.get_preferred_width(-1);
            return natural;
        };
        const sides = Math.max(side(this._leftBin), side(this._rightBin));
        if (!sides)
            return clock.w + 8 * s;
        // Symmetric: the clock stays centred where GNOME puts it.
        return clock.w + 2 * (sides + 14 * s);
    }

    _target(state) {
        const target = this._computeTarget(state);
        // Where each layer's content sits once settled (see _apply).
        const key = this._layerKey(state);
        // The plain idle island has no content of its own: keep the compact
        // layer at its last size while it fades out.
        if (key !== State.IDLE)
            this._layerTargets[key] = target;
        return target;
    }

    _computeTarget(state) {
        const clock = this._clockRect();
        const s = this.scale;
        const cx = clock.x + clock.w / 2;
        const monitor = Main.layoutManager.primaryMonitor;
        const clampX = (w) => Math.max(monitor.x + 8 * s, Math.min(cx - w / 2, monitor.x + monitor.width - w - 8 * s));
        switch (state) {
        case State.COMPACT: {
            const w = this._compactWidth(clock);
            return {x: clampX(w), y: clock.y, w, h: clock.h, r: clock.h / 2, a: 1, o: 0, g: 0};
        }
        case State.BANNER: {
            const [bw, bh] = this._bannerSize;
            const w = Math.max(bw * s, clock.w);
            const h = bh * s;
            return {x: clampX(w), y: clock.y, w, h, r: BANNER_RADIUS * s, a: 1, o: 0, g: this._glassOn ? 1 : 0};
        }
        case State.OPEN: {
            const [ow, oh] = this._theme.openSize;
            const w = Math.min(ow * s, monitor.width - 16 * s);
            const h = (oh + this._openExtra) * s;
            return {x: clampX(w), y: clock.y, w, h, r: OPEN_RADIUS * s, a: 1, o: 1, g: this._glassOn ? 1 : 0};
        }
        default: {
            // Hovered, the idle island shows itself: a black pill around the clock.
            const w = clock.w + (this._peek ? 16 * s : 0);
            return {x: clampX(w), y: clock.y, w, h: clock.h, r: clock.h / 2, a: this._peek ? 1 : 0, o: 0, g: 0};
        }
        }
    }

    _retargetSoon() {
        if (this._retargetId)
            return;
        this._retargetId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._retargetId = 0;
            this._retarget();
            return GLib.SOURCE_REMOVE;
        });
    }

    /** Moves to the current state's geometry without re-running the transition. */
    _retarget() {
        const target = this._target(this._state);
        if (this._spring.running)
            this._spring.animateTo(target, this._preset());
        else
            this._spring.set(target);
        this._syncClock();
    }

    /** The open panel follows light/dark; the pill and banners stay black. */
    _syncLight() {
        if (this._theme.dark)
            this._openLayer.remove_style_class_name('islet-light');
        else
            this._openLayer.add_style_class_name('islet-light');
    }

    _preset() {
        return Presets[this._theme.springPreset] ?? Presets.standard;
    }

    _apply({x, y, w, h, r, a, o, g = 0}) {
        const ix = Math.round(x), iy = Math.round(y);
        const width = Math.max(1, Math.round(w)), height = Math.max(1, Math.round(h));
        this.set_position(ix, iy);
        this.set_size(width, height);

        const colors = this._theme.colors;
        const bg = mixColor(Palette.pill, colors.bg, o);
        // Where the island is glass, the glass paints it: the flat colour steps back.
        bg[3] = a * (1 - g);
        // A hairline: the closed pill stays readable on a black top bar.
        const closedEdge = 0.1 * a * (1 - o) * (1 - g);
        const border = this._theme.dark || o < 0.5
            ? `rgba(255,255,255,${(closedEdge + 0.07 * o * (1 - g)).toFixed(3)})`
            : `rgba(0,0,0,${(0.08 * o * (1 - g)).toFixed(3)})`;
        this._bg.set_size(width, height);
        this._applyGlass(ix, iy, width, height, r, g);
        this._bg.set_style(`background-color: ${cssColor(bg)}; border-radius: ${Math.round(r)}px; border: ${a > 0.01 ? 1 : 0}px solid ${border};`);

        // Content stays where it will end up on screen while the shape moves
        // around it: laid out at its final size, never nudged by a rounding.
        const place = (layer, key) => {
            const target = this._layerTargets[key];
            if (!layer.visible || !target)
                return;
            if (key !== State.OPEN)
                layer.set_size(Math.round(target.w), Math.round(target.h));
            layer.set_position(Math.round(target.x) - ix, Math.round(target.y) - iy);
        };
        place(this._compactLayer, State.COMPACT);
        place(this._bannerLayer, State.BANNER);
        place(this._openLayer, State.OPEN);

        // The shadow belongs to the open island only, at its final size: it fades
        // in as the island opens and is gone once it has closed.
        const shadow = Math.max(0, Math.min(1, (o - 0.55) / 0.45));
        if (shadow > 0.005) {
            const t = this._layerTargets[State.OPEN];
            const shape = t ? `${Math.round(t.x)},${Math.round(t.y)},${Math.round(t.w)},${Math.round(t.h)}` : '';
            if (t && shape !== this._shadowShape) {
                this._shadowShape = shape;
                this._shadow.set_position(Math.round(t.x), Math.round(t.y));
                this._shadow.set_size(Math.round(t.w), Math.round(t.h));
                this._shadow.set_style(`border-radius: ${Math.round(t.r)}px;`);
            }
            this._shadow.visible = true;
            this._shadow.opacity = Math.round(255 * shadow);
        } else if (this._shadow.visible) {
            this._shadow.opacity = 0;
            this._shadow.visible = false;
        }
    }

    // MARK: Liquid Glass

    /** Shapes the glass with the island, and keeps its background still on screen. */
    _applyGlass(ix, iy, width, height, r, g) {
        if (!this._glassOn && g < 0.004) {
            if (this._glass.actor.visible)
                this._glass.update({width, height, radius: r, scale: this.scale, dark: true, alpha: 0});
            return;
        }
        this._glass.actor.set_position(0, 0);
        this._glass.actor.set_size(width, height);
        if (this._glassRect)
            this._glass.placeBackground(this._glassRect.x - ix, this._glassRect.y - iy);
        // Banners stay dark (white text); the open island follows the theme.
        const dark = this._state === State.BANNER || this._theme.dark;
        this._glass.update({width, height, radius: r, scale: this.scale, dark, alpha: g});
    }

    /**
     * Captures what's under the island, the island itself hidden for that
     * instant (no frame is drawn in between: nothing flickers). Downscaled: the
     * shader blurs it anyway.
     */
    _captureBackground() {
        if (!this._glassOn || !this.get_stage())
            return;
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        const s = this.scale;
        const targets = [this._layerTargets[State.OPEN], this._layerTargets[State.BANNER], this._target(this._state)]
            .filter(Boolean);
        const margin = 24 * s;
        const left = Math.max(monitor.x, Math.min(...targets.map(t => t.x)) - margin);
        const top = Math.max(monitor.y, Math.min(...targets.map(t => t.y)) - margin);
        const right = Math.min(monitor.x + monitor.width, Math.max(...targets.map(t => t.x + t.w)) + margin);
        const bottom = Math.min(monitor.y + monitor.height, Math.max(...targets.map(t => t.y + t.h)) + margin);
        const rect = new Mtk.Rectangle({x: Math.round(left), y: Math.round(top),
            width: Math.round(right - left), height: Math.round(bottom - top)});
        if (rect.width < 2 || rect.height < 2)
            return;
        const stage = global.stage;
        let content = null;
        const opacity = this._root.opacity;
        this._root.opacity = 0;
        try {
            const [, , , full] = stage.get_capture_final_size(rect);
            // Half resolution: the blur follows anyway, and it costs a quarter.
            const scale = Math.max(0.25, (full || 1) * 0.5);
            try {
                content = stage.paint_to_content(rect, scale, null, Clutter.PaintFlag.NO_CURSORS);
            } catch {
                content = stage.paint_to_content(rect, scale, Clutter.PaintFlag.NO_CURSORS);
            }
        } catch (e) {
            console.warn(`Islet: background capture failed: ${e.message}`);
        } finally {
            this._root.opacity = opacity;
        }
        if (!content)
            return;
        this._glassRect = {x: rect.x, y: rect.y};
        const [ix, iy] = [this.x, this.y];
        this._glass.setBackground(content, rect.x - ix, rect.y - iy, rect.width, rect.height);
    }

    /** While the island is glass, its background follows what's behind (a few times a second). */
    _syncGlassRefresh() {
        const glassy = this._glassOn && (this._state === State.OPEN || this._state === State.BANNER);
        if (glassy && !this._glassRefreshId) {
            this._captureBackground();
            this._glassRefreshId = GLib.timeout_add(GLib.PRIORITY_LOW, 500, () => {
                this._captureBackground();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (glassy) {
            // New state, new extent: capture again now.
            this._captureBackground();
        } else if (!glassy && this._glassRefreshId) {
            GLib.source_remove(this._glassRefreshId);
            this._glassRefreshId = 0;
        }
    }

    /** The glass's highlight leans towards the pointer. */
    _leanGlass(event) {
        if (!this._glassOn || this._state !== State.OPEN)
            return;
        const [px, py] = event.get_coords();
        const [ix, iy] = this.get_transformed_position();
        const [iw, ih] = this.get_transformed_size();
        this._glass.leanTowards(((px - ix) / iw - 0.5) * 2, ((py - iy) / ih - 0.5) * 2);
        if (!this._lightId) {
            this._lightId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
                if (this._glass.stepLight())
                    return GLib.SOURCE_CONTINUE;
                this._lightId = 0;
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    /** GNOME's clock hides while the pill shows its own copy on black. */
    _syncClock() {
        if (!this._clock)
            return;
        const opacity = this._state !== State.IDLE || this._peek ? 0 : 255;
        if (this._clock.opacity === opacity)
            return;
        this._clock.remove_transition('opacity');
        if (this._clock.mapped)
            this._clock.ease({opacity, duration: 120, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        else
            this._clock.opacity = opacity;
    }

    /** The layer that shows for a state (the idle island, hovered, shows the compact one). */
    _layerKey(state) {
        return state === State.IDLE && this._peek ? State.COMPACT : state;
    }

    // MARK: States

    _go(state) {
        this._state = state;
        if (state !== State.IDLE)
            this._peek = false;
        const shown = this._layerKey(state);
        const layers = {
            [State.COMPACT]: this._compactLayer,
            [State.BANNER]: this._bannerLayer,
            [State.OPEN]: this._openLayer,
        };
        // Fade the old content out quickly, the new one in once the shape has moved.
        for (const [key, layer] of Object.entries(layers)) {
            layer.remove_transition('opacity');
            if (key === shown) {
                if (!layer.visible) {
                    layer.opacity = 0;
                    layer.visible = true;
                }
                if (key === State.OPEN) {
                    // Settles into place as the shape opens: a short drop, no scaling.
                    layer.remove_transition('translation-y');
                    layer.translation_y = -10;
                    layer.ease({translation_y: 0, delay: 40, duration: 420, mode: Clutter.AnimationMode.EASE_OUT_QUINT});
                }
                layer.ease({opacity: 255, delay: key === State.OPEN ? 70 : key === State.BANNER ? 60 : 30,
                    duration: key === State.OPEN ? 260 : 200, mode: Clutter.AnimationMode.EASE_OUT_CUBIC});
            } else if (layer.visible) {
                layer.ease({opacity: 0, duration: key === State.OPEN ? 110 : 90, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    onStopped: finished => {
                        if (!finished || this._layerKey(this._state) === key)
                            return;
                        layer.visible = false;
                        // A banner's content goes once it has faded out.
                        if (layer === this._bannerLayer)
                            this._clearBanner();
                    }});
            }
        }
        this._syncClock();
        const target = this._target(state);
        this._syncGlassRefresh();
        this._spring.animateTo(target, this._preset());
        // Place the layers for the new state before the next frame is drawn:
        // a layer shown now must not appear one frame where the old state had it.
        this._apply(this._spring.values);
        this._syncHover();
    }

    /**
     * Shows content around the clock, or nothing (null) to go back to GNOME's clock.
     *
     * @param {Clutter.Actor|null} left - shown left of the clock
     * @param {Clutter.Actor|null} right - shown right of the clock
     */
    setCompact(left, right) {
        this._replaceChild(this._leftBin, left);
        this._replaceChild(this._rightBin, right);
        this._compact = left || right ? {left, right} : null;
        if (this._state === State.OPEN || this._state === State.BANNER)
            return;
        this._go(this._compact ? State.COMPACT : State.IDLE);
    }

    /** Call after the compact content changed size. */
    relayoutCompact() {
        if (this._state === State.COMPACT)
            this._spring.animateTo(this._target(State.COMPACT), this._preset());
    }

    _replaceChild(bin, child) {
        const old = bin.get_child();
        if (old === child)
            return;
        bin.set_child(child);
        if (old && old !== child)
            old.destroy();
    }

    /**
     * Shows a banner under the clock. It stays until hideBanner() (the caller
     * owns the timing); `actor` is destroyed when replaced.
     *
     * @param {Clutter.Actor} actor - its content
     * @param {number} width - in logical pixels
     * @param {number} height - in logical pixels
     */
    showBanner(actor, width, height) {
        this._bannerSize = [width, height];
        const old = this._bannerLayer.get_child();
        this._bannerLayer.set_child(actor);
        old?.destroy();
        if (this._state === State.OPEN)
            return;
        if (this._state === State.BANNER) {
            // Next banner: a little pulse instead of a full transition.
            actor.opacity = 0;
            actor.ease({opacity: 255, duration: 200, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            this._spring.animateTo(this._target(State.BANNER), this._preset());
            return;
        }
        this._go(State.BANNER);
    }

    hideBanner() {
        if (this._state === State.BANNER)
            this._go(this._compact ? State.COMPACT : State.IDLE);
        else if (!this._bannerLayer.visible)
            this._clearBanner();
    }

    _clearBanner() {
        const old = this._bannerLayer.get_child();
        if (!old)
            return;
        this._bannerLayer.set_child(null);
        old.destroy();
    }

    get bannerVisible() {
        return this._state === State.BANNER;
    }

    /** The open panel's content (set once). */
    setOpenContent(actor) {
        this._openLayer.set_child(actor);
        this._openContent = actor;
        this._sizeOpenContent();
        this._theme.connectObject('changed', () => this._sizeOpenContent(), this);
    }

    _sizeOpenContent() {
        const [w, h] = this._theme.openSize;
        this._openContent?.set_size(w * this.scale, (h + this._openExtra) * this.scale);
    }

    /** Some tabs (notes, Claude) want more room: the island grows while they show. */
    setOpenExtra(extra) {
        if (this._openExtra === extra)
            return;
        this._openExtra = extra;
        this._sizeOpenContent();
        if (this._state === State.OPEN)
            this._spring.animateTo(this._target(State.OPEN), this._preset());
    }

    open() {
        if (this._state === State.OPEN)
            return true;
        if (Main.overview.visible)
            Main.overview.hide();
        this._catcher.set_position(0, 0);
        this._catcher.set_size(global.stage.width, global.stage.height);
        this._catcher.show();
        const grab = Main.pushModal(this._root, {actionMode: Shell.ActionMode.POPUP});
        // GNOME 50 dropped the seat state: the grab then always succeeds.
        if (grab.get_seat_state && grab.get_seat_state() === Clutter.GrabState.NONE) {
            Main.popModal(grab);
            this._catcher.hide();
            return false;
        }
        this._grab = grab;
        // Clutter skips non-reactive actors when delivering events: keys are
        // watched on the island itself, which takes the keyboard focus.
        this._capturedId = this.connect('captured-event', (_a, event) => this._onCaptured(event));
        this.grab_key_focus();
        this._go(State.OPEN);
        this.emit('opened');
        return true;
    }

    close() {
        if (this._state !== State.OPEN)
            return;
        if (this._capturedId) {
            this.disconnect(this._capturedId);
            this._capturedId = 0;
        }
        if (this._grab) {
            Main.popModal(this._grab);
            this._grab = null;
        }
        this._catcher.hide();
        const banner = this._bannerLayer.get_child();
        this._go(banner ? State.BANNER : this._compact ? State.COMPACT : State.IDLE);
        this.emit('closed');
    }

    toggle() {
        if (this._state === State.OPEN)
            this.close();
        else
            this.open();
    }

    _onCaptured(event) {
        if (event.type() === Clutter.EventType.MOTION)
            this._leanGlass(event);
        if (this.debug && event.type() === Clutter.EventType.KEY_PRESS)
            console.log(`Islet selftest: key ${event.get_key_symbol()} reached the island (${this._state})`);
        if (event.type() === Clutter.EventType.KEY_PRESS && event.get_key_symbol() === Clutter.KEY_Escape &&
            this._state === State.OPEN) {
            this.close();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    // MARK: Input

    _onHover() {
        // Leaving is confirmed a moment later: at the very edge, a pointer
        // flickering in and out must not make the island shiver.
        if (this._leaveId) {
            GLib.source_remove(this._leaveId);
            this._leaveId = 0;
        }
        if (this.hover) {
            this._hovered = true;
            this._syncHover();
            return;
        }
        this._leaveId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 90, () => {
            this._leaveId = 0;
            this._hovered = this.hover;
            this._syncHover();
            return GLib.SOURCE_REMOVE;
        });
    }

    /**
     * Hovering invites a click: the island swells gently (a GPU transform, no
     * relayout), the pointer becomes a hand, and the idle island shows itself
     * as a black pill around the clock.
     */
    _syncHover() {
        const hover = Boolean(this._hovered) && this._state !== State.OPEN;
        if (hover !== this._pointer) {
            this._pointer = hover;
            setPointerCursor(this, hover);
        }

        const peek = hover && this._state === State.IDLE;
        if (peek !== this._peek) {
            this._peek = peek;
            const layer = this._compactLayer;
            layer.remove_transition('opacity');
            if (peek) {
                layer.visible = true;
                layer.ease({opacity: 255, duration: 140, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            } else if (this._state === State.IDLE) {
                layer.ease({opacity: 0, duration: 120, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    onStopped: finished => {
                        if (finished && !this._peek && this._state === State.IDLE)
                            layer.visible = false;
                    }});
            }
            this._syncClock();
            this._spring.animateTo(this._target(this._state), this._preset());
        }

        const animate = St.Settings.get().enable_animations;
        let scale = 1;
        if (hover && animate)
            scale = this._state === State.BANNER ? 1.02 : 1.05;
        if (this.scale_x === scale && !this.get_transition('scale-x'))
            return;
        this.remove_transition('scale-x');
        this.remove_transition('scale-y');
        if (!animate) {
            this.set_scale(scale, scale);
            return;
        }
        this.ease({
            scale_x: scale,
            scale_y: scale,
            duration: hover ? 380 : 260,
            mode: hover ? Clutter.AnimationMode.EASE_OUT_QUINT : Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
    }

    vfunc_button_release_event(event) {
        if (this._state === State.OPEN)
            return Clutter.EVENT_PROPAGATE;
        this.emit('activate', event.get_button());
        return Clutter.EVENT_STOP;
    }

    vfunc_button_press_event() {
        return this._state === State.OPEN ? Clutter.EVENT_PROPAGATE : Clutter.EVENT_STOP;
    }

    vfunc_touch_event(event) {
        if (this._state !== State.OPEN && event.type() === Clutter.EventType.TOUCH_END) {
            this.emit('activate', 1);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    vfunc_scroll_event(event) {
        if (this._state === State.OPEN)
            return Clutter.EVENT_PROPAGATE;
        this.emit('scroll', event.get_scroll_direction());
        return Clutter.EVENT_STOP;
    }

    // MARK: Teardown

    _onDestroy() {
        if (this._retargetId)
            GLib.source_remove(this._retargetId);
        if (this._leaveId)
            GLib.source_remove(this._leaveId);
        if (this._glassRefreshId)
            GLib.source_remove(this._glassRefreshId);
        if (this._lightId)
            GLib.source_remove(this._lightId);
        if (this._grab) {
            Main.popModal(this._grab);
            this._grab = null;
        }
        this._spring.destroy();
        // When GNOME itself shuts down, its clock may already be gone.
        try {
            this._clock.opacity = 255;
            this._clock.disconnectObject(this);
        } catch {
            // Nothing left to restore.
        }
        this._dateMenu?.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        St.ThemeContext.get_for_stage(global.stage).disconnectObject(this);
        this._theme.disconnectObject(this);
        Main.overview.disconnectObject(this);
        global.display.disconnectObject(this);
        // Leave the root first, then take it down with the shadow and catcher.
        const root = this._root;
        this._root = null;
        root.remove_child(this);
        root.destroy();
    }
});
