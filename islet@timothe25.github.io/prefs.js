// SPDX-License-Identifier: MIT
// Islet's preferences, in GNOME's own style.

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const TABS = () => [
    ['home', _('Home'), 'user-home-symbolic'],
    ['notifications', _('Notifications'), 'preferences-system-notifications-symbolic'],
    ['notes', _('Notes'), 'document-edit-symbolic'],
    ['controls', _('Controls'), 'preferences-other-symbolic'],
    ['claude', _('Claude'), 'user-available-symbolic'],
    ['timer', _('Timer'), 'alarm-symbolic'],
    ['capture', _('Capture'), 'camera-photo-symbolic'],
];

function comboRow(settings, key, title, subtitle, choices) {
    const model = new Gtk.StringList();
    choices.forEach(([, name]) => model.append(name));
    const row = new Adw.ComboRow({title, subtitle, model});
    const sync = () => {
        const index = choices.findIndex(([id]) => id === settings.get_string(key));
        row.selected = Math.max(0, index);
    };
    sync();
    row.connect('notify::selected', () => {
        const id = choices[row.selected]?.[0];
        if (id && id !== settings.get_string(key))
            settings.set_string(key, id);
    });
    settings.connect(`changed::${key}`, sync);
    return row;
}

function switchRow(settings, key, title, subtitle = '') {
    const row = new Adw.SwitchRow({title, subtitle});
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

/** A row showing a keyboard shortcut; click to record a new one. */
function shortcutRow(settings, key, title) {
    const row = new Adw.ActionRow({title, activatable: true});
    const shortcut = new Gtk.ShortcutLabel({disabled_text: _('Disabled'), valign: Gtk.Align.CENTER});
    const clear = new Gtk.Button({icon_name: 'edit-clear-symbolic', valign: Gtk.Align.CENTER,
        tooltip_text: _('Disable'), css_classes: ['flat']});
    row.add_suffix(shortcut);
    row.add_suffix(clear);
    const sync = () => {
        shortcut.accelerator = settings.get_strv(key)[0] ?? '';
        clear.visible = Boolean(shortcut.accelerator);
    };
    sync();
    settings.connect(`changed::${key}`, sync);
    clear.connect('clicked', () => settings.set_strv(key, []));
    row.connect('activated', () => {
        const dialog = new Adw.AlertDialog({
            heading: title,
            body: _('Press the new shortcut, or Escape to cancel.'),
        });
        dialog.add_response('cancel', _('Cancel'));
        const controller = new Gtk.EventControllerKey();
        controller.connect('key-pressed', (_c, keyval, keycode, state) => {
            const mask = state & Gtk.accelerator_get_default_mod_mask();
            if (keyval === Gdk.KEY_Escape && !mask) {
                dialog.close();
                return Gdk.EVENT_STOP;
            }
            if (!mask || [Gdk.KEY_Control_L, Gdk.KEY_Control_R, Gdk.KEY_Alt_L, Gdk.KEY_Alt_R,
                Gdk.KEY_Shift_L, Gdk.KEY_Shift_R, Gdk.KEY_Super_L, Gdk.KEY_Super_R].includes(keyval))
                return Gdk.EVENT_STOP;
            if (Gtk.accelerator_valid(keyval, mask)) {
                settings.set_strv(key, [Gtk.accelerator_name_with_keycode(null, keyval, keycode, mask)]);
                dialog.close();
            }
            return Gdk.EVENT_STOP;
        });
        dialog.add_controller(controller);
        dialog.present(row.get_root());
    });
    return row;
}

export default class IsletPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(680, 760);
        window.search_enabled = true;

        // General.
        const general = new Adw.PreferencesPage({title: _('General'), icon_name: 'preferences-system-symbolic'});

        // After an update, GNOME runs the previous version until the next login:
        // new settings (Liquid Glass…) would seem to do nothing.
        const installed = this.metadata['version-name'] ?? '';
        const running = settings.get_string('running-version');
        if (running !== installed) {
            const notice = new Adw.PreferencesGroup();
            const row = new Adw.ActionRow({
                title: running ? _('Islet %s is installed, %s is running').replace('%s', installed).replace('%s', running)
                    : _('Islet %s is installed').replace('%s', installed),
                subtitle: _('Log out and back in to use it: GNOME keeps the previous version until then.'),
            });
            row.add_prefix(new Gtk.Image({icon_name: 'software-update-available-symbolic'}));
            row.add_css_class('property');
            notice.add(row);
            general.add(notice);
        }
        const behaviour = new Adw.PreferencesGroup({title: _('The Clock'),
            description: _('Islet lives in GNOME’s clock: click it to open the island.')});
        behaviour.add(comboRow(settings, 'clock-click', _('Click on the clock'), _('A right-click always opens the other one'), [
            ['island', _('Opens the island')],
            ['calendar', _('Opens GNOME’s calendar')],
        ]));
        general.add(behaviour);

        const shortcuts = new Adw.PreferencesGroup({title: _('Keyboard Shortcuts')});
        shortcuts.add(shortcutRow(settings, 'quick-note-shortcut', _('New quick note')));
        shortcuts.add(shortcutRow(settings, 'color-picker-shortcut', _('Eyedropper')));
        shortcuts.add(shortcutRow(settings, 'toggle-island-shortcut', _('Open or close the island')));
        general.add(shortcuts);

        const gnome = new Adw.PreferencesGroup({title: _('Instead of GNOME’s Pop-ups')});
        gnome.add(switchRow(settings, 'replace-osd', _('Volume and brightness'), _('Shown around the clock instead of the centre of the screen')));
        gnome.add(switchRow(settings, 'replace-banners', _('Notification banners'), _('Dropped from the island instead of the top of the screen. Critical ones keep GNOME’s banner.')));
        general.add(gnome);
        window.add(general);

        // Appearance.
        const appearance = new Adw.PreferencesPage({title: _('Appearance'), icon_name: 'applications-graphics-symbolic'});
        const look = new Adw.PreferencesGroup({title: _('Open Island'),
            description: _('Closed, the island is always black, like a camera housing.')});
        look.add(comboRow(settings, 'theme', _('Style'), '', [
            ['auto', _('Follow GNOME')], ['dark', _('Dark')], ['light', _('Light')],
        ]));
        look.add(comboRow(settings, 'material', _('Material'), _('Liquid Glass: the island bends and blurs what is behind it'), [
            ['opaque', _('Opaque')], ['glass', _('Liquid Glass')],
        ]));
        look.add(comboRow(settings, 'accent', _('Accent colour'), '', [
            ['artwork', _('Album artwork')], ['system', _('GNOME accent colour')], ['blue', _('Blue')], ['teal', _('Teal')],
            ['green', _('Green')], ['yellow', _('Yellow')], ['orange', _('Orange')], ['red', _('Red')],
            ['pink', _('Pink')], ['purple', _('Purple')], ['slate', _('Slate')],
        ]));
        look.add(comboRow(settings, 'island-size', _('Size'), '', [
            ['compact', _('Compact')], ['standard', _('Standard')], ['large', _('Large')],
        ]));
        look.add(comboRow(settings, 'animation-speed', _('Animations'), _('GNOME’s “Reduce Animation” setting is respected'), [
            ['gentle', _('Gentle')], ['standard', _('Standard')], ['brisk', _('Brisk')],
        ]));
        appearance.add(look);

        // Tabs: order and visibility.
        const tabs = new Adw.PreferencesGroup({title: _('Tabs'), description: _('Reorder with the arrows; hide what you don’t use.')});
        const tabRows = [];
        const buildTabs = () => {
            tabRows.forEach(r => tabs.remove(r));
            tabRows.length = 0;
            const all = TABS();
            const order = settings.get_strv('tab-order').filter(id => all.some(([t]) => t === id));
            all.forEach(([id]) => !order.includes(id) && order.push(id));
            const hidden = settings.get_strv('hidden-tabs');
            order.forEach((id, index) => {
                const [, title, iconName] = all.find(([t]) => t === id);
                const row = new Adw.SwitchRow({title, active: !hidden.includes(id)});
                row.add_prefix(new Gtk.Image({icon_name: iconName}));
                const move = (delta) => {
                    const next = [...order];
                    const [item] = next.splice(index, 1);
                    next.splice(index + delta, 0, item);
                    settings.set_strv('tab-order', next);
                };
                const up = new Gtk.Button({icon_name: 'go-up-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'],
                    sensitive: index > 0, tooltip_text: _('Move up')});
                up.connect('clicked', () => move(-1));
                const down = new Gtk.Button({icon_name: 'go-down-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'],
                    sensitive: index < order.length - 1, tooltip_text: _('Move down')});
                down.connect('clicked', () => move(1));
                row.add_suffix(up);
                row.add_suffix(down);
                row.connect('notify::active', () => {
                    const set = new Set(settings.get_strv('hidden-tabs'));
                    if (row.active)
                        set.delete(id);
                    else
                        set.add(id);
                    settings.set_strv('hidden-tabs', [...set]);
                });
                tabs.add(row);
                tabRows.push(row);
            });
        };
        buildTabs();
        settings.connect('changed::tab-order', buildTabs);
        appearance.add(tabs);
        window.add(appearance);

        // Activities.
        const activities = new Adw.PreferencesPage({title: _('Activities'), icon_name: 'view-reveal-symbolic'});
        const live = new Adw.PreferencesGroup({title: _('Around the Clock and in Banners')});
        live.add(switchRow(settings, 'activity-media', _('Now playing'), _('Artwork and equaliser while music plays (any MPRIS player)')));
        live.add(switchRow(settings, 'track-preview', _('New song'), _('Title and artist when the song changes')));
        live.add(switchRow(settings, 'activity-volume', _('Volume')));
        live.add(switchRow(settings, 'activity-brightness', _('Brightness')));
        live.add(switchRow(settings, 'activity-battery', _('Charging and low battery')));
        live.add(switchRow(settings, 'activity-bluetooth', _('Bluetooth devices'), _('Headphones, speakers, keyboards and mice as they connect')));
        live.add(switchRow(settings, 'activity-notifications', _('Notifications')));
        live.add(switchRow(settings, 'activity-screenshot', _('Screenshots and recordings')));
        live.add(switchRow(settings, 'activity-claude', _('Claude'), _('Working, answered, asking for permission')));
        activities.add(live);
        window.add(activities);

        // Claude.
        const claude = new Adw.PreferencesPage({title: _('Claude'), icon_name: 'user-available-symbolic'});
        const model = new Adw.PreferencesGroup({title: _('Claude'),
            description: _('Islet uses Claude Code and your Claude account. Nothing is stored: conversations stay in memory.')});
        model.add(comboRow(settings, 'claude-model', _('Model'), '', [
            ['claude-opus-5-5', _('Opus 5.5 — most capable')],
            ['claude-sonnet-5-5', _('Sonnet 5.5 — balanced')],
            ['claude-haiku-5-5', _('Haiku 5.5 — fastest')],
        ]));
        model.add(comboRow(settings, 'claude-effort', _('Answers'), '', [
            ['low', _('Quick')], ['medium', _('Balanced')], ['high', _('Thorough')],
        ]));
        model.add(comboRow(settings, 'claude-autonomy', _('Actions'), _('Commands always ask first'), [
            ['ask', _('Ask before every action')],
            ['accept-edits', _('Edit files without asking')],
        ]));
        claude.add(model);
        window.add(claude);

        // About.
        const about = new Adw.PreferencesPage({title: _('About'), icon_name: 'help-about-symbolic'});
        const info = new Adw.PreferencesGroup();
        const meta = this.metadata;
        const header = new Adw.ActionRow({title: 'Islet', subtitle: _('Version %s').replace('%s', meta['version-name'] ?? String(meta.version ?? ''))});
        info.add(header);
        const link = (title, url) => {
            const row = new Adw.ActionRow({title, activatable: true});
            row.add_suffix(new Gtk.Image({icon_name: 'adw-external-link-symbolic'}));
            row.connect('activated', () => Gtk.show_uri(window, url, Gdk.CURRENT_TIME));
            return row;
        };
        info.add(link(_('Website and source code'), meta.url));
        info.add(link(_('Report a problem'), `${meta.url}/issues`));
        about.add(info);
        const privacy = new Adw.PreferencesGroup({title: _('Privacy'),
            description: _('No telemetry, no account. Notes are saved on this computer only (~/.local/share/islet). Network: album artwork from the player’s own address, and Claude when you use it.')});
        about.add(privacy);
        window.add(about);
    }
}
