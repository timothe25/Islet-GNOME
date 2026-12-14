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
    const total = Math.max(0, Math.floor(us / 1e6));
    const m = Math.floor(total / 60), s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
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
        this._media.current?.refreshPosition();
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

class Agenda {
    constructor(theme) {
        this._theme = theme;
        this.actor = new St.BoxLayout({style_class: 'islet-agenda', ...vertical(), x_expand: true, y_expand: true});
        const header = new St.BoxLayout({x_expand: true});
        this._date = label('', 'islet-agenda-date', {x_expand: true});
        header.add_child(this._date);
        header.add_child(iconButton('x-office-calendar-symbolic', _('Open GNOME calendar'), () => this.openCalendar?.()));
        this.actor.add_child(header);
        this._week = new St.BoxLayout({style_class: 'islet-week', x_expand: true});
        this.actor.add_child(this._week);
        this._events = new St.BoxLayout({style_class: 'islet-events', ...vertical(), x_expand: true, y_expand: true});
        this.actor.add_child(this._events);

        this._source = Main.panel.statusArea.dateMenu?._eventSource ?? null;
        this._source?.connectObject('changed', () => this.sync(), this);
        theme.connectObject('changed', () => this.sync(), this);
        this.sync();
    }

    _weekStart() {
        const now = GLib.DateTime.new_now_local();
        const first = Shell.util_get_week_start(); // 0 = Sunday, as GNOME's calendar
        const dow = now.get_day_of_week() % 7;
        const diff = (dow - first + 7) % 7;
        return now.add_days(-diff);
    }

    sync() {
        const now = GLib.DateTime.new_now_local();
        this._date.text = now.format(_('%A %e %B')).replace(/\s+/g, ' ').trim();
        this._week.destroy_all_children();
        const start = this._weekStart();
        for (let i = 0; i < 7; i++) {
            const day = start.add_days(i);
            const today = day.get_day_of_year() === now.get_day_of_year() && day.get_year() === now.get_year();
            const cell = new St.BoxLayout({...vertical(), style_class: `islet-day${today ? ' islet-today' : ''}`, x_expand: true});
            cell.add_child(new St.Label({text: day.format('%a').slice(0, 2), style_class: 'islet-day-name', x_align: Clutter.ActorAlign.CENTER}));
            // A fixed circle with the number centred in it, for every day: today's is filled.
            const circle = new St.Bin({
                style_class: 'islet-day-circle',
                x_align: Clutter.ActorAlign.CENTER,
                child: new St.Label({
                    text: String(day.get_day_of_month()),
                    style_class: 'islet-day-number',
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.CENTER,
                }),
            });
            if (today)
                circle.set_style(`background-color: ${this._theme.accentCss};`);
            cell.add_child(circle);
            const jsDay = new Date(day.get_year(), day.get_month() - 1, day.get_day_of_month());
            const dot = new St.Widget({style_class: 'islet-day-dot', x_align: Clutter.ActorAlign.CENTER});
            dot.opacity = this._source?.hasEvents?.(jsDay) ? 255 : 0;
            cell.add_child(dot);
            this._week.add_child(cell);
        }

        this._events.destroy_all_children();
        const begin = new Date();
        begin.setHours(0, 0, 0, 0);
        const end = new Date(begin);
        end.setDate(end.getDate() + 1);
        const events = this._source?.getEvents?.(begin, end) ?? [];
        const upcoming = events.filter(e => e.end > new Date()).slice(0, 3);
        if (!this._source?.hasCalendars && !events.length) {
            this._events.add_child(label(_('No calendar. Add an account in Settings › Online Accounts.'), 'islet-secondary islet-wrap'));
            return;
        }
        if (!upcoming.length) {
            this._events.add_child(label(_('Nothing else today'), 'islet-secondary'));
            return;
        }
        for (const event of upcoming) {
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
    }

    destroy() {
        this._player.destroy();
        this._agenda.destroy();
    }
}
