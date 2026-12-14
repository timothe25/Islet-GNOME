// SPDX-License-Identifier: MIT
// The open island: a row of tabs and the current page.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {icon, iconButton, vertical} from './widgets.js';

export const OpenPanel = GObject.registerClass({
    Signals: {
        'tab-changed': {param_types: [GObject.TYPE_STRING]},
        'settings': {},
    },
}, class IsletOpenPanel extends St.BoxLayout {
    _init(settings) {
        super._init({style_class: 'islet-panel', ...vertical(), x_expand: true, y_expand: true});
        this._settings = settings;
        this._tabs = new Map();
        this._current = null;

        this._header = new St.BoxLayout({style_class: 'islet-panel-header', x_expand: true});
        this._tabBar = new St.BoxLayout({style_class: 'islet-tabbar', x_expand: true});
        this._header.add_child(this._tabBar);
        this._title = new St.Label({style_class: 'islet-panel-title', y_align: Clutter.ActorAlign.CENTER});
        this._header.add_child(this._title);
        this._header.add_child(iconButton('islet:gear', _('Islet Settings'), () => this.emit('settings')));
        this.add_child(this._header);

        this._stack = new St.Widget({style_class: 'islet-page-stack', x_expand: true, y_expand: true,
            layout_manager: new Clutter.BinLayout(), clip_to_allocation: true});
        this.add_child(this._stack);

        settings.connectObject('changed::tab-order', () => this._rebuildBar(),
            'changed::hidden-tabs', () => this._rebuildBar(), this);
        this.connect('destroy', () => {
            settings.disconnectObject(this);
            for (const tab of this._tabs.values())
                tab.destroy?.();
        });
    }

    addTab(tab) {
        this._tabs.set(tab.id, tab);
        tab.actor.visible = false;
        tab.actor.x_expand = tab.actor.y_expand = true;
        this._stack.add_child(tab.actor);
        this._rebuildBar();
    }

    get visibleTabs() {
        const order = this._settings.get_strv('tab-order').filter(id => this._tabs.has(id));
        for (const id of this._tabs.keys()) {
            if (!order.includes(id))
                order.push(id);
        }
        const hidden = this._settings.get_strv('hidden-tabs');
        const visible = order.filter(id => !hidden.includes(id));
        return visible.length ? visible : ['home'];
    }

    _rebuildBar() {
        this._tabBar.destroy_all_children();
        this._buttons = new Map();
        for (const id of this.visibleTabs) {
            const tab = this._tabs.get(id);
            if (!tab)
                continue;
            const button = new St.Button({
                style_class: 'islet-tab',
                child: icon(tab.icon, 16),
                can_focus: true,
                toggle_mode: false,
                accessible_name: tab.title,
            });
            button.connect('clicked', () => this.show(id));
            this._tabBar.add_child(button);
            this._buttons.set(id, button);
        }
        if (this._current && !this._buttons.has(this._current))
            this.show(this.visibleTabs[0]);
        else
            this._syncButtons();
    }

    _syncButtons() {
        for (const [id, button] of this._buttons ?? []) {
            if (id === this._current)
                button.add_style_pseudo_class('checked');
            else
                button.remove_style_pseudo_class('checked');
        }
    }

    get current() {
        return this._current;
    }

    tab(id) {
        return this._tabs.get(id);
    }

    show(id) {
        if (!this._tabs.has(id))
            id = this.visibleTabs[0];
        const previous = this._current ? this._tabs.get(this._current) : null;
        const next = this._tabs.get(id);
        if (previous === next) {
            next.onShow?.();
            return;
        }
        const order = this.visibleTabs;
        const direction = Math.sign(order.indexOf(id) - order.indexOf(this._current)) || 1;
        // Transitions never finish on an actor that isn't on screen: while the
        // island is closed, switch at once, or the old page would stay over the new.
        const animate = this.mapped && St.Settings.get().enable_animations;
        previous?.onHide?.();
        this._current = id;
        for (const tab of this._tabs.values()) {
            const actor = tab.actor;
            if (tab === next || (tab === previous && animate))
                continue;
            actor.remove_all_transitions();
            actor.visible = false;
            actor.opacity = 255;
            actor.translation_x = 0;
        }
        if (previous && animate) {
            const actor = previous.actor;
            actor.remove_all_transitions();
            // Gone for the pointer at once, faded out for the eye.
            actor.reactive = false;
            actor.ease({opacity: 0, translation_x: -direction * 24, duration: 140,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onStopped: () => {
                    actor.reactive = true;
                    if (this._current !== previous.id) {
                        actor.visible = false;
                        actor.opacity = 255;
                    }
                    actor.translation_x = 0;
                }});
        }
        const actor = next.actor;
        actor.remove_all_transitions();
        actor.visible = true;
        actor.reactive = true;
        if (animate) {
            actor.opacity = 0;
            actor.translation_x = direction * 24;
            actor.ease({opacity: 255, translation_x: 0, duration: 260, mode: Clutter.AnimationMode.EASE_OUT_QUINT});
        } else {
            actor.opacity = 255;
            actor.translation_x = 0;
        }
        // The page shown on top of the others.
        this._stack.set_child_above_sibling(actor, null);
        this._title.text = next.title;
        this._syncButtons();
        next.onShow?.();
        this._settings.set_string('last-tab', id);
        this.emit('tab-changed', id);
    }

    /** The island opened: the page may want focus or a refresh. */
    opened() {
        this._tabs.get(this._current)?.onShow?.();
    }

    closed() {
        for (const tab of this._tabs.values())
            tab.onIslandClosed?.();
    }
});
