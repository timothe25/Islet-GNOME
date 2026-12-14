// SPDX-License-Identifier: MIT
// Damped springs driven by the actor's frame clock.
//
// Clutter's easing modes have no spring, and the island's whole feel comes from
// one: a size change that settles with a hint of overshoot and keeps its velocity
// when retargeted halfway (open, then close before the end).

import Clutter from 'gi://Clutter';
import St from 'gi://St';

/** Presets: response (seconds for one oscillation) and damping fraction. */
// Damping close to 1: the shape settles with a barely visible overshoot (well
// under a pixel on the open island), never a wobble that rounding turns into a
// visible shiver.
export const Presets = {
    gentle: {response: 0.55, damping: 0.94},
    standard: {response: 0.44, damping: 0.9},
    brisk: {response: 0.34, damping: 0.87},
};

function animationsEnabled() {
    return St.Settings.get().enable_animations;
}

/**
 * Animates a set of named numeric values toward targets and calls `apply(values)`
 * on every frame. One Spring per animated thing (the island geometry, a fade…).
 */
export class Spring {
    /**
     * @param {Clutter.Actor} actor - drives the frame clock (must be on stage)
     * @param {object} values - initial values, e.g. {width: 10, height: 10}
     * @param {(values: object) => void} apply - called with the current values
     */
    constructor(actor, values, apply) {
        this._actor = actor;
        this._apply = apply;
        this._state = {};
        for (const [key, value] of Object.entries(values))
            this._state[key] = {from: value, to: value, value, velocity: 0};
        this._params = Presets.standard;
        this._timeline = null;
        this._start = 0;
        this._onDone = null;
    }

    get values() {
        const out = {};
        for (const [key, s] of Object.entries(this._state))
            out[key] = s.value;
        return out;
    }

    target(key) {
        return this._state[key]?.to;
    }

    get running() {
        return this._timeline !== null;
    }

    /** Jumps to values without animating. */
    set(values) {
        this._stop();
        for (const [key, value] of Object.entries(values)) {
            const s = this._state[key] ?? (this._state[key] = {});
            Object.assign(s, {from: value, to: value, value, velocity: 0});
        }
        this._apply(this.values);
    }

    /**
     * Animates toward `targets`, keeping the current velocity of every value.
     *
     * @param {object} targets - target values
     * @param {object} [params] - {response, damping} (a preset)
     * @param {Function} [onDone] - called once settled (not when retargeted)
     */
    animateTo(targets, params = Presets.standard, onDone = null) {
        if (!animationsEnabled() || !this._actor.get_stage()) {
            this.set(targets);
            onDone?.();
            return;
        }
        // Time comes from the timeline, i.e. the frame clock (presentation times):
        // steps between frames stay even.
        const now = this._now();
        // Freeze each value where it is, with its velocity, then retarget.
        this._sample(now);
        for (const [key, to] of Object.entries(targets)) {
            const s = this._state[key] ?? (this._state[key] = {value: to, velocity: 0});
            s.from = s.value;
            s.v0 = s.velocity;
            s.to = to;
        }
        for (const s of Object.values(this._state)) {
            s.from = s.value;
            s.v0 = s.velocity;
        }
        this._params = {...params, response: params.response * St.Settings.get().slow_down_factor};
        this._start = now;
        this._onDone = onDone;
        if (!this._timeline) {
            // The duration only bounds the timeline; the spring decides when it ends.
            this._timeline = new Clutter.Timeline({actor: this._actor, duration: 60000});
            this._timeline.connect('new-frame', () => this._frame());
            this._timeline.connect('completed', () => this._finish());
            this._timeline.start();
            this._start = 0;
        }
    }

    _now() {
        return this._timeline ? this._timeline.get_elapsed_time() / 1000 : 0;
    }

    _sample(now) {
        if (!this._timeline)
            return;
        const t = now - this._start;
        for (const s of Object.values(this._state)) {
            const [x, v] = this._solve(s, t);
            s.value = x;
            s.velocity = v;
        }
    }

    /** Position and velocity of an underdamped (or critically damped) spring at t. */
    _solve(s, t) {
        const {response, damping} = this._params;
        const w0 = 2 * Math.PI / Math.max(response, 0.01);
        const zeta = Math.min(damping, 0.999);
        const wd = w0 * Math.sqrt(1 - zeta * zeta);
        const x0 = s.from - s.to;
        const v0 = s.v0 ?? 0;
        const decay = Math.exp(-zeta * w0 * t);
        const b = (v0 + zeta * w0 * x0) / wd;
        const cos = Math.cos(wd * t), sin = Math.sin(wd * t);
        const x = decay * (x0 * cos + b * sin);
        const v = decay * ((-zeta * w0) * (x0 * cos + b * sin) + (-x0 * wd * sin + b * wd * cos));
        return [s.to + x, v];
    }

    _frame() {
        this._sample(this._now());
        let settled = true;
        for (const s of Object.values(this._state)) {
            // Settled once nothing would move by a tenth of a pixel any more.
            const scale = Math.max(1, Math.abs(s.to - s.from));
            const tolerance = Math.min(0.1, 0.002 * scale);
            if (Math.abs(s.value - s.to) > tolerance || Math.abs(s.velocity) > tolerance * 10) {
                settled = false;
                break;
            }
        }
        if (settled) {
            for (const s of Object.values(this._state)) {
                s.value = s.to;
                s.velocity = 0;
            }
        }
        this._apply(this.values);
        if (settled)
            this._finish();
    }

    _finish() {
        for (const s of Object.values(this._state)) {
            s.value = s.to;
            s.velocity = 0;
        }
        this._apply(this.values);
        this._stop();
        const done = this._onDone;
        this._onDone = null;
        done?.();
    }

    _stop() {
        if (this._timeline) {
            this._timeline.stop();
            this._timeline.run_dispose();
            this._timeline = null;
        }
    }

    destroy() {
        this._onDone = null;
        this._stop();
    }
}

/** Linear interpolation. */
export function mix(a, b, t) {
    return a + (b - a) * t;
}

/** Interpolates two [r, g, b, a] colours. */
export function mixColor(a, b, t) {
    return a.map((v, i) => v + (b[i] - v) * t);
}

export function cssColor([r, g, b, a = 1]) {
    return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${a.toFixed(3)})`;
}
