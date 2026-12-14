// SPDX-License-Identifier: MIT
// Notifications: GNOME's own list, as cards. Opening one runs its default action.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {listNotifications, NotificationList} from '../system.js';
import {icon, iconButton, label, relativeTime, textButton, vertical} from '../widgets.js';

export class NotificationsTab {
    constructor() {
        this.id = 'notifications';
        this.title = _('Notifications');
        this.icon = 'islet:bell';
        this._list = new NotificationList();
        this._dnd = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});

        this.actor = new St.BoxLayout({style_class: 'islet-notifications', ...vertical(), x_expand: true, y_expand: true});

        const toolbar = new St.BoxLayout({style_class: 'islet-toolbar', x_expand: true});
        this._dndButton = textButton(_('Do Not Disturb'), () => {
            this._dnd.set_boolean('show-banners', !this._dnd.get_boolean('show-banners'));
        }, 'islet-chip', 'notifications-disabled-symbolic');
        toolbar.add_child(this._dndButton);
        toolbar.add_child(new St.Widget({x_expand: true}));
        this._clear = textButton(_('Clear All'), () => this._clearAll(), 'islet-chip');
        toolbar.add_child(this._clear);
        this.actor.add_child(toolbar);

        this._scroll = new St.ScrollView({style_class: 'islet-scroll', x_expand: true, y_expand: true,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: true});
        this._box = new St.BoxLayout({...vertical(), style_class: 'islet-cards', x_expand: true});
        if (this._scroll.set_child)
            this._scroll.set_child(this._box);
        else
            this._scroll.add_actor(this._box);
        this.actor.add_child(this._scroll);

        this._empty = new St.BoxLayout({...vertical(), style_class: 'islet-empty', x_expand: true, y_expand: true,
            x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
        this._empty.add_child(icon('islet:bell', 32, 'islet-empty-icon'));
        this._empty.add_child(label(_('No notifications'), 'islet-empty-title'));
        this.actor.add_child(this._empty);

        this._list.connectObject('changed', () => this._queueSync(), this);
        this._dnd.connectObject('changed::show-banners', () => this._syncDnd(), this);
        this._syncDnd();
        this._dirty = true;
    }

    _syncDnd() {
        const on = !this._dnd.get_boolean('show-banners');
        if (on)
            this._dndButton.add_style_pseudo_class('checked');
        else
            this._dndButton.remove_style_pseudo_class('checked');
    }

    _queueSync() {
        this._dirty = true;
        if (this.actor.mapped)
            this.sync();
    }

    sync() {
        this._dirty = false;
        this._box.destroy_all_children();
        const notifications = listNotifications();
        this._empty.visible = notifications.length === 0;
        this._scroll.visible = notifications.length > 0;
        this._clear.visible = notifications.length > 0;
        for (const notification of notifications.slice(0, 40))
            this._box.add_child(this._card(notification));
    }

    _card(notification) {
        const card = new St.Button({style_class: 'islet-card', x_expand: true, can_focus: true});
        const row = new St.BoxLayout({x_expand: true});
        const source = notification.source;
        const gicon = notification.gicon ?? source?.icon ?? null;
        const image = new St.Icon({style_class: 'islet-card-icon', icon_size: 32, y_align: Clutter.ActorAlign.START});
        if (gicon)
            image.gicon = gicon;
        else
            image.icon_name = 'dialog-information-symbolic';
        row.add_child(image);

        const text = new St.BoxLayout({...vertical(), x_expand: true});
        const header = new St.BoxLayout({x_expand: true});
        header.add_child(label(source?.title ?? '', 'islet-caption', {x_expand: true}));
        header.add_child(label(relativeTime(notification.datetime, _), 'islet-caption'));
        text.add_child(header);
        text.add_child(label(notification.title ?? '', 'islet-card-title'));
        if (notification.body) {
            const body = new St.Label({text: notification.body.replace(/\s+/g, ' ').trim(), style_class: 'islet-card-body'});
            body.clutter_text.line_wrap = true;
            body.clutter_text.ellipsize = 3;
            body.clutter_text.set_line_wrap_mode?.(2);
            text.add_child(body);
        }
        row.add_child(text);
        const close = iconButton('window-close-symbolic', _('Dismiss'), () => {
            try {
                notification.destroy();
            } catch {
                // Already gone.
            }
        }, 'islet-icon-button islet-card-close', 12);
        row.add_child(close);
        card.set_child(row);
        card.connect('clicked', () => {
            this.onActivate?.();
            try {
                notification.activate();
            } catch {
                // The app went away.
            }
        });
        return card;
    }

    _clearAll() {
        for (const notification of listNotifications()) {
            if (notification.resident)
                continue;
            try {
                notification.destroy();
            } catch {
                // Already gone.
            }
        }
    }

    onShow() {
        if (this._dirty)
            this.sync();
    }

    destroy() {
        this._list.disconnectObject(this);
        this._list.destroy();
        this._dnd.disconnectObject(this);
    }
}
