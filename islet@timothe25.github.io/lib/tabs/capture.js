// SPDX-License-Identifier: MIT
// Capture: GNOME's screenshot and screencast tools one click away, and the last
// capture.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {EyedropperPanel} from '../eyedropper.js';
import {Artwork, icon, iconButton, label, openUri, vertical} from '../widgets.js';

// GNOME's screenshot UI modes.
const SCREENSHOT = 0;
const SCREENCAST = 1;

function bigButton(iconName, title, subtitle, onClick) {
    const box = new St.BoxLayout({style_class: 'islet-big-button-box', x_expand: true});
    box.add_child(icon(iconName, 22, 'islet-big-button-icon'));
    const text = new St.BoxLayout({...vertical(), y_align: Clutter.ActorAlign.CENTER});
    text.add_child(label(title, 'islet-big-button-title'));
    text.add_child(label(subtitle, 'islet-caption'));
    box.add_child(text);
    const button = new St.Button({style_class: 'islet-big-button', child: box, x_expand: true, can_focus: true});
    button.connect('clicked', onClick);
    return button;
}

export class CaptureTab {
    constructor({close, pickColor, screenshots, settings}) {
        this.id = 'capture';
        this.title = _('Capture');
        this.icon = 'islet:camera';
        this._close = close;
        this._last = null;

        this.actor = new St.BoxLayout({style_class: 'islet-capture', x_expand: true, y_expand: true});

        // Left: GNOME's capture tools and the last capture.
        const left = new St.BoxLayout({...vertical(), style_class: 'islet-capture-left', x_expand: true});
        left.add_child(bigButton('islet:camera', _('Screenshot'), _('Screen, window or area'), () => this._open(SCREENSHOT)));
        left.add_child(bigButton('islet:record', _('Record Screen'), _('Screen or area'), () => this._open(SCREENCAST)));

        this._recent = new St.BoxLayout({style_class: 'islet-recent', x_expand: true, visible: false});
        this._thumb = new Artwork(40, 8, 'image-x-generic-symbolic');
        this._recent.add_child(this._thumb);
        const text = new St.BoxLayout({...vertical(), x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._name = label('', 'islet-card-title');
        text.add_child(label(_('Last capture'), 'islet-caption'));
        text.add_child(this._name);
        this._recent.add_child(text);
        this._recent.add_child(iconButton('document-open-symbolic', _('Open'), () => this._last && openUri(this._last.get_uri()), 'islet-tool', 14));
        this._recent.add_child(iconButton('folder-open-symbolic', _('Show in Folder'), () => {
            const parent = this._last?.get_parent();
            if (parent)
                openUri(parent.get_uri());
        }, 'islet-tool', 14));
        left.add_child(this._recent);
        this._hint = label(_('Tip: Print Screen opens the same tools from anywhere.'), 'islet-caption islet-hint');
        left.add_child(this._hint);
        this.actor.add_child(left);

        this.actor.add_child(new St.Widget({style_class: 'islet-separator'}));

        // Right: the same eyedropper as in Controls.
        this._eyedropper = new EyedropperPanel({settings, pickColor});
        this.actor.add_child(this._eyedropper.actor);

        screenshots.connectObject('taken', (_w, file) => this.setLast(file), this);
        this._screenshots = screenshots;
    }

    setLast(file) {
        this._last = file;
        this._recent.visible = Boolean(file);
        this._hint.visible = !file;
        if (!file)
            return;
        const image = /\.(png|jpe?g)$/i.test(file.get_basename());
        this._thumb.setFile(image ? file : null);
        this._name.text = file.get_basename();
    }

    _open(mode) {
        this._close();
        // Once the island's grab is gone.
        if (this._openId)
            GLib.source_remove(this._openId);
        this._openId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180, () => {
            this._openId = 0;
            Main.screenshotUI?.open(mode).catch?.(e => console.warn(`Islet: ${e.message}`));
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        if (this._openId)
            GLib.source_remove(this._openId);
        this._screenshots.disconnectObject(this);
    }
}
