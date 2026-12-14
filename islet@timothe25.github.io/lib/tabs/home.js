// SPDX-License-Identifier: MIT
// Home: the player and this week's calendar.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {Artwork, Equalizer, icon, iconButton, label, vertical} from '../widgets.js';

function formatTime(us) {
    const total = Math.max(0, Math.floor((Number(us) || 0) / 1e6));
    const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), sec = total % 60;
    const pad = n => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

class Player {
    constructor(media, theme) {
        this._media = media;
        this._theme = theme;
        this._tick = 0;
        this._dragging = false;

        this.actor = new St.BoxLayout({style_class: 'islet-player', ...vertical(), x_expand: true, y_expand: true});

        const top = new St.BoxLayout({style_class: 'islet-player-top', x_expand: true});
        this._art = new Artwork(84, 14);
        const artButton = new St.Button({child: this._art, style_class: 'islet-art-button', accessible_name: _('Show the player')});
        artButton.connect('clicked', () => this._media.current?.raise());
        top.add_child(artButton);

        const info = new St.BoxLayout({...vertical(), x_expand: true, y_align: Clutter.ActorAlign.CENTER, style_class: 'islet-player-info'});
        this._app = label('', 'islet-caption');
        this._title = label('', 'islet-player-title');
        this._artist = label('', 'islet-secondary');
        info.add_child(this._app);
        info.add_child(this._title);
        info.add_child(this._artist);
        top.add_child(info);
        this._eq = new Equalizer(18);
        top.add_child(this._eq);
        this.actor.add_child(top);

        const progress = new St.BoxLayout({style_class: 'islet-progress', x_expand: true});
        this._elapsed = label('0:00', 'islet-time');
        this._slider = new Slider(0);
        this._slider.x_expand = true;
        this._slider.accessible_name = _('Position');
        this._slider.connect('drag-begin', () => {
            this._dragging = true;
        });
        this._slider.connect('drag-end', () => {
            this._dragging = false;
            this._media.current?.seek(this._slider.value);
        });
        this._slider.connect('scroll-event', () => Clutter.EVENT_STOP);
        this._duration = label('0:00', 'islet-time');
        progress.add_child(this._elapsed);
        progress.add_child(this._slider);
        progress.add_child(this._duration);
        this.actor.add_child(progress);

        const controls = new St.BoxLayout({style_class: 'islet-player-controls', x_align: Clutter.ActorAlign.CENTER});
        this._prev = iconButton('media-skip-backward-symbolic', _('Previous'), () => this._media.current?.previous(), 'islet-media-button', 20);
        this._play = iconButton('media-playback-start-symbolic', _('Play'), () => this._media.current?.playPause(), 'islet-media-button islet-media-play', 26);
        this._next = iconButton('media-skip-forward-symbolic', _('Next'), () => this._media.current?.next(), 'islet-media-button', 20);
        controls.add_child(this._prev);
        controls.add_child(this._play);
        controls.add_child(this._next);
        this.actor.add_child(controls);

        this._empty = new St.BoxLayout({...vertical(), style_class: 'islet-empty', x_expand: true, y_expand: true,
            y_align: Clutter.ActorAlign.CENTER, x_align: Clutter.ActorAlign.CENTER});
        this._empty.add_child(icon('audio-x-generic-symbolic', 32, 'islet-empty-icon'));
        this._empty.add_child(label(_('Nothing playing'), 'islet-empty-title'));
        this._empty.add_child(label(_('Play music in any app: it shows up here.'), 'islet-secondary'));

        this.root = new St.Widget({layout_manager: new Clutter.BinLayout(), x_expand: true, y_expand: true});
        this.root.add_child(this.actor);
        this.root.add_child(this._empty);

        media.connectObject('changed', () => this.sync(), 'artwork', () => this.sync(),
            'position', () => this._syncPosition(), this);
        theme.connectObject('changed', () => this.sync(), this);
        this.sync();
    }

    sync() {
        const player = this._media.current;
        this.actor.visible = Boolean(player);
        this._empty.visible = !player;
        if (!player)
            return;
        this._app.text = player.identity;
        this._title.text = player.title || _('Unknown title');
        this._artist.text = player.artist || player.album || '';
        this._art.setFile(this._media.artwork);
        this._eq.playing = player.playing;
        this._eq.setColor(this._theme.accentCss);
        this._play.child.icon_name = player.playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._play.accessible_name = player.playing ? _('Pause') : _('Play');
        this._prev.reactive = player.canPrevious;
        this._prev.opacity = player.canPrevious ? 255 : 90;
        this._next.reactive = player.canNext;
        this._next.opacity = player.canNext ? 255 : 90;
        this._slider.reactive = player.canSeek;
        this._syncPosition();
    }

    _syncPosition() {
        const player = this._media.current;
        if (!player || this._dragging)
            return;
        const length = player.length;
        const position = player.position;
        this._slider.value = length > 0 ? Math.min(1, position / length) : 0;
        this._elapsed.text = formatTime(position);
        this._duration.text = length > 0 ? formatTime(length) : '–:––';
    }

    /** Position only advances while the island is open. */
    startTicking() {
        this.stopTicking();
        // Fresh from the player: title, length and position as they are now.
        this._media.current?.refresh?.() ?? this._media.current?.refreshPosition();
        this._tick = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            this._syncPosition();
            return GLib.SOURCE_CONTINUE;
        });
    }

    stopTicking() {
        if (this._tick)
            GLib.source_remove(this._tick);
        this._tick = 0;
    }

    destroy() {
        this.stopTicking();
        this._media.disconnectObject(this);
        this._theme.disconnectObject(this);
    }
}

const DAY_MS = 24 * 3600 * 1000;

function startOfDay(date) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    return d;
}

function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function addDays(date, n) {
    const d = new Date(date);
    d.setDate(d.getDate() + n);
    return d;
}

function glibDate(date) {
    return GLib.DateTime.new_local(date.getFullYear(), date.getMonth() + 1, date.getDate(), 12, 0, 0);
}

/** A week of GNOME's calendar: arrows change the week, a day shows its events. */
class Agenda {
    constructor(theme) {
        this._theme = theme;
        this._selected = startOfDay(new Date());
        this._requested = false;
        this.actor = new St.BoxLayout({style_class: 'islet-agenda', ...vertical(), x_expand: true, y_expand: true});

        const header = new St.BoxLayout({x_expand: true, style_class: 'islet-agenda-header'});
        this._date = new St.Button({style_class: 'islet-agenda-date-button', x_expand: true, x_align: Clutter.ActorAlign.START,
            child: label('', 'islet-agenda-date'), accessible_name: _('Back to today'), can_focus: true});
        this._date.connect('clicked', () => this.select(new Date()));
        header.add_child(this._date);
        header.add_child(iconButton('go-previous-symbolic', _('Previous week'), () => this.select(addDays(this._selected, -7), -1), 'islet-tool', 14));
        header.add_child(iconButton('go-next-symbolic', _('Next week'), () => this.select(addDays(this._selected, 7), 1), 'islet-tool', 14));
        header.add_child(iconButton('x-office-calendar-symbolic', _('Open GNOME calendar'), () => this.openCalendar?.(), 'islet-tool', 14));
        this.actor.add_child(header);

        this._weekClip = new St.Widget({layout_manager: new Clutter.BinLayout(), x_expand: true, clip_to_allocation: true});
        this._week = new St.BoxLayout({style_class: 'islet-week', x_expand: true});
        this._weekClip.add_child(this._week);
        this.actor.add_child(this._weekClip);
        this._events = new St.BoxLayout({style_class: 'islet-events', ...vertical(), x_expand: true, y_expand: true});
        this.actor.add_child(this._events);

        this._source = Main.panel.statusArea.dateMenu?._eventSource ?? null;
        this._source?.connectObject('changed', () => this.sync(), this);
        theme.connectObject('changed', () => this.sync(), this);
        this.sync();
    }

    _weekStart(date) {
        const first = Shell.util_get_week_start(); // 0 = Sunday, as GNOME's calendar
        const diff = (date.getDay() - first + 7) % 7;
        return startOfDay(addDays(date, -diff));
    }

    /**
     * Shows a day (and its week). Weeks outside what GNOME's calendar loaded are
     * asked for; GNOME's own range comes back when the island closes.
     *
     * @param {Date} date - the day
     * @param {number} slide - -1 / 1 to slide the week in from a side
     */
    select(date, slide = 0) {
        const before = this._weekStart(this._selected).getTime();
        this._selected = startOfDay(date);
        const start = this._weekStart(this._selected);
        if (start.getTime() !== before && this._source?.requestRange) {
            const today = this._weekStart(new Date()).getTime();
            if (start.getTime() !== today || this._requested) {
                this._source.requestRange(start, addDays(start, 7));
                this._requested = true;
            }
        }
        this.sync();
        if (slide && St.Settings.get().enable_animations) {
            this._week.translation_x = slide * 40;
            this._week.opacity = 0;
            this._week.ease({translation_x: 0, opacity: 255, duration: 320, mode: Clutter.AnimationMode.EASE_OUT_QUINT});
        }
        this._events.opacity = 0;
        this._events.ease({opacity: 255, duration: 220, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    /** Back to today, and GNOME's calendar gets its own range back. */
    reset() {
        const changed = !sameDay(this._selected, new Date());
        this._selected = startOfDay(new Date());
        if (this._requested) {
            this._requested = false;
            Main.panel.statusArea.dateMenu?._calendar?._rebuildCalendar?.();
        }
        if (changed)
            this.sync();
    }

    sync() {
        const now = new Date();
        const today = startOfDay(now);
        const selected = this._selected;
        const isToday = sameDay(selected, today);
        this._date.child.text = glibDate(selected).format(_('%A %e %B')).replace(/\s+/g, ' ').trim();
        this._date.reactive = !isToday;

        this._week.destroy_all_children();
        const start = this._weekStart(selected);
        for (let i = 0; i < 7; i++) {
            const day = addDays(start, i);
            const isDayToday = sameDay(day, today);
            const isSelected = sameDay(day, selected);
            const cell = new St.BoxLayout({...vertical(), x_expand: true});
            cell.add_child(new St.Label({text: glibDate(day).format('%a').slice(0, 2), style_class: 'islet-day-name',
                x_align: Clutter.ActorAlign.CENTER}));
            // A fixed circle with the number centred in it.
            const circle = new St.Button({
                style_class: `islet-day-circle${isSelected ? ' islet-day-selected' : ''}${isDayToday ? ' islet-today' : ''}`,
                x_align: Clutter.ActorAlign.CENTER,
                can_focus: true,
                accessible_name: glibDate(day).format('%A %e %B'),
                child: new St.Label({text: String(day.getDate()), style_class: 'islet-day-number',
                    x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER}),
            });
            const accent = this._theme.accentCss;
            if (isSelected && isDayToday)
                circle.set_style(`background-color: ${accent};`);
            else if (isSelected)
                circle.set_style(`box-shadow: inset 0 0 0 2px ${accent};`);
            else if (isDayToday)
                circle.child.set_style(`color: ${accent};`);
            circle.connect('clicked', () => this.select(day));
            cell.add_child(circle);
            const dot = new St.Widget({style_class: 'islet-day-dot', x_align: Clutter.ActorAlign.CENTER});
            dot.opacity = this._source?.hasEvents?.(day) ? 255 : 0;
            cell.add_child(dot);
            this._week.add_child(cell);
        }

        this._events.destroy_all_children();
        const begin = startOfDay(selected);
        const end = new Date(begin.getTime() + DAY_MS);
        const events = this._source?.getEvents?.(begin, end) ?? [];
        const shown = (isToday ? events.filter(e => e.end > now) : events).slice(0, 3);
        if (!this._source?.hasCalendars && !events.length) {
            this._events.add_child(label(_('No calendar. Add an account in Settings › Online Accounts.'), 'islet-secondary islet-wrap'));
            return;
        }
        if (!shown.length) {
            this._events.add_child(label(isToday ? _('Nothing else today') : _('No events'), 'islet-secondary'));
            return;
        }
        for (const event of shown) {
            const row = new St.BoxLayout({style_class: 'islet-event', x_expand: true});
            const bar = new St.Widget({style_class: 'islet-event-bar'});
            bar.set_style(`background-color: ${this._theme.accentCss};`);
            row.add_child(bar);
            const text = new St.BoxLayout({...vertical(), x_expand: true});
            text.add_child(label(event.summary || _('Event'), 'islet-event-title'));
            const allDay = event.date <= begin && event.end >= end;
            const time = allDay ? _('All day')
                : `${GLib.DateTime.new_from_unix_local(event.date.getTime() / 1000).format('%R')} – ${GLib.DateTime.new_from_unix_local(event.end.getTime() / 1000).format('%R')}`;
            text.add_child(label(time, 'islet-secondary'));
            row.add_child(text);
            this._events.add_child(row);
        }
    }

    destroy() {
        this.reset();
        this._source?.disconnectObject(this);
        this._theme.disconnectObject(this);
    }
}

export class HomeTab {
    constructor({media, theme, openCalendar}) {
        this.id = 'home';
        this.title = _('Home');
        this.icon = 'islet:home';
        this._player = new Player(media, theme);
        this._agenda = new Agenda(theme);
        this._agenda.openCalendar = openCalendar;
        this.actor = new St.BoxLayout({style_class: 'islet-home', x_expand: true, y_expand: true});
        this.actor.add_child(this._player.root);
        this.actor.add_child(new St.Widget({style_class: 'islet-separator'}));
        this.actor.add_child(this._agenda.actor);
    }

    onShow() {
        this._player.sync();
        this._player.startTicking();
        this._agenda.sync();
    }

    onHide() {
        this._player.stopTicking();
    }

    onIslandClosed() {
        this._player.stopTicking();
        this._agenda.reset();
    }

    destroy() {
        this._player.destroy();
        this._agenda.destroy();
    }
}
