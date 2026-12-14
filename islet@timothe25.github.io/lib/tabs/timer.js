// SPDX-License-Identifier: MIT
// Timer: presets, +1 min, pause.

import Clutter from 'gi://Clutter';
import St from 'gi://St';
import {gettext as _, ngettext} from 'resource:///org/gnome/shell/extensions/extension.js';

import {formatDuration} from '../timer.js';
import {iconButton, Ring, textButton, vertical} from '../widgets.js';

const PRESETS = [1, 3, 5, 10, 15, 25];

export class TimerTab {
    constructor({timer, theme}) {
        this.id = 'timer';
        this.title = _('Timer');
        this.icon = 'islet:timer';
        this._timer = timer;
        this._theme = theme;

        this.actor = new St.BoxLayout({style_class: 'islet-timer', x_expand: true, y_expand: true});

        const dial = new St.Widget({layout_manager: new Clutter.BinLayout(), style_class: 'islet-timer-dial',
            y_align: Clutter.ActorAlign.CENTER});
        this._ring = new Ring(150, 7);
        dial.add_child(this._ring);
        this._time = new St.Label({style_class: 'islet-timer-time', x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
        dial.add_child(this._time);
        this.actor.add_child(dial);

        const side = new St.BoxLayout({...vertical(), x_expand: true, y_align: Clutter.ActorAlign.CENTER, style_class: 'islet-timer-side'});
        const grid = new St.Widget({layout_manager: new Clutter.GridLayout({column_homogeneous: true, row_homogeneous: true, column_spacing: 8, row_spacing: 8}),
            style_class: 'islet-presets', x_expand: true});
        const layout = grid.layout_manager;
        this.presets = [];
        PRESETS.forEach((minutes, i) => {
            const button = textButton(ngettext('%d min', '%d min', minutes).format(minutes), () => timer.start(minutes * 60), 'islet-preset');
            button.x_expand = true;
            this.presets.push(button);
            layout.attach(button, i % 3, Math.floor(i / 3), 1, 1);
        });
        side.add_child(grid);

        const controls = new St.BoxLayout({style_class: 'islet-timer-controls', x_align: Clutter.ActorAlign.CENTER});
        this._add = textButton(_('+1 min'), () => timer.addMinute(), 'islet-chip');
        this._pause = iconButton('media-playback-pause-symbolic', _('Pause'), () => timer.togglePause(), 'islet-media-button islet-media-play', 20);
        this._cancel = iconButton('process-stop-symbolic', _('Cancel'), () => timer.cancel(), 'islet-media-button', 18);
        controls.add_child(this._add);
        controls.add_child(this._pause);
        controls.add_child(this._cancel);
        side.add_child(controls);
        this.actor.add_child(side);

        timer.connectObject('changed', () => this.sync(), 'tick', () => this.sync(), this);
        theme.connectObject('changed', () => this.sync(), this);
        this.sync();
    }

    sync() {
        const t = this._timer;
        this._time.text = t.active ? formatDuration(t.remaining) : '0:00';
        this._ring.progress = t.active ? t.progress : 0;
        this._ring.setColor([255, 159, 10]);
        this._pause.child.icon_name = t.running ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._pause.accessible_name = t.running ? _('Pause') : _('Resume');
        this._pause.visible = t.active;
        this._cancel.visible = t.active;
    }

    destroy() {
        this._timer.disconnectObject(this);
        this._theme.disconnectObject(this);
    }
}

