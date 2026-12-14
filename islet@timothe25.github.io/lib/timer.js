// SPDX-License-Identifier: MIT
// A countdown that survives the screen lock (GNOME disables extensions while the
// screen is locked): its end time is kept in the settings.

import GLib from 'gi://GLib';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

/** Signals: 'changed', 'tick' (once a second while running), 'finished'. */
export class TimerService extends EventEmitter {
    constructor(settings) {
        super();
        this._settings = settings;
        this._tick = 0;
        this.total = settings.get_int('timer-total');
        // Wall-clock end (µs since the epoch) while running, remaining seconds while paused.
        const end = Number(settings.get_int64('timer-end'));
        const paused = settings.get_int('timer-paused');
        if (end > 0) {
            this._end = end;
            if (this.remaining <= 0) {
                // It ended while the screen was locked.
                this._clear();
                this._finishedIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    this._finishedIdle = 0;
                    this.emit('finished');
                    return GLib.SOURCE_REMOVE;
                });
            } else {
                this._startTicking();
            }
        } else if (paused > 0) {
            this._paused = paused;
        }
    }

    get running() {
        return Boolean(this._end);
    }

    get paused() {
        return Boolean(this._paused);
    }

    get active() {
        return this.running || this.paused;
    }

    /** Seconds left. */
    get remaining() {
        if (this._end)
            return Math.max(0, Math.ceil((this._end - GLib.get_real_time()) / 1e6));
        return this._paused ?? 0;
    }

    get progress() {
        return this.total > 0 ? 1 - this.remaining / this.total : 0;
    }

    start(seconds) {
        this.total = seconds;
        this._paused = 0;
        this._end = GLib.get_real_time() + seconds * 1e6;
        this._save();
        this._startTicking();
        this.emit('changed');
    }

    addMinute() {
        if (!this.active) {
            this.start(60);
            return;
        }
        this.total += 60;
        if (this._end)
            this._end += 60e6;
        else
            this._paused += 60;
        this._save();
        this.emit('changed');
    }

    togglePause() {
        if (this._end) {
            this._paused = this.remaining;
            this._end = 0;
            this._stopTicking();
        } else if (this._paused) {
            this._end = GLib.get_real_time() + this._paused * 1e6;
            this._paused = 0;
            this._startTicking();
        }
        this._save();
        this.emit('changed');
    }

    cancel() {
        this._clear();
        this.emit('changed');
    }

    _clear() {
        this._end = 0;
        this._paused = 0;
        this._stopTicking();
        this._save();
    }

    _save() {
        this._settings.set_int('timer-total', this.total);
        this._settings.set_int64('timer-end', this._end ?? 0);
        this._settings.set_int('timer-paused', this._paused ?? 0);
    }

    _startTicking() {
        this._stopTicking();
        this._tick = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            if (this.remaining <= 0) {
                this._tick = 0;
                this._clear();
                this.emit('changed');
                this.emit('finished');
                return GLib.SOURCE_REMOVE;
            }
            this.emit('tick');
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopTicking() {
        if (this._tick)
            GLib.source_remove(this._tick);
        this._tick = 0;
    }

    destroy() {
        this._stopTicking();
        if (this._finishedIdle)
            GLib.source_remove(this._finishedIdle);
    }
}

export function formatDuration(seconds) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    const pad = n => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
