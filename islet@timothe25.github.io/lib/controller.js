// SPDX-License-Identifier: MIT
// Wires the services to the island: what shows around the clock, which banners
// drop, which tab opens.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {InjectionManager, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {ClaudeService} from './claude.js';
import {hex, pickColor} from './colorPicker.js';
import {formatColor} from './eyedropper.js';
import {Island, State} from './island.js';
import {MediaService} from './media.js';
import {NotesStore} from './notesStore.js';
import {OpenPanel} from './panel.js';
import {BannerInterceptor, BatteryService, BluetoothService, OsdInterceptor, ScreenshotWatcher} from './system.js';
import {Theme} from './theme.js';
import {TimerService, formatDuration} from './timer.js';
import {Artwork, Equalizer, icon, label, LevelBar, Ring, setIconsDir, textButton, vertical} from './widgets.js';

import {CaptureTab} from './tabs/capture.js';
import {ClaudeTab} from './tabs/claude.js';
import {ControlsTab} from './tabs/controls.js';
import {HomeTab} from './tabs/home.js';
import {NotesTab} from './tabs/notes.js';
import {NotificationsTab} from './tabs/notifications.js';
import {TimerTab} from './tabs/timer.js';

const CLAUDE_COLOR = [217, 119, 87];
const TIMER_COLOR = [255, 159, 10];
const BANNER_WIDTH = 380;
const BANNER_HEIGHT = 66;

/** A banner's usual layout: image, two lines, something on the right. */
function bannerContent(leading, title, subtitle, trailing = null) {
    const box = new St.BoxLayout({style_class: 'islet-banner-box', x_expand: true, y_expand: true});
    if (leading)
        box.add_child(leading);
    const text = new St.BoxLayout({...vertical(), x_expand: true, y_align: Clutter.ActorAlign.CENTER, style_class: 'islet-banner-text'});
    text.add_child(label(title, 'islet-banner-title'));
    if (subtitle)
        text.add_child(label(subtitle, 'islet-banner-subtitle'));
    box.add_child(text);
    if (trailing)
        box.add_child(trailing);
    return box;
}

export class Controller {
    constructor(extension) {
        this._extension = extension;
        this._settings = extension.getSettings();
        // The preferences compare it with the installed files (an update waits for the next login).
        this._settings.set_string('running-version', extension.metadata['version-name'] ?? '');
        setIconsDir(`${extension.path}/icons`);
        this._injections = new InjectionManager();
        this._banners = [];
        this._currentBanner = null;
        this._bannerTimeout = 0;
        this._transient = null;
        this._transientTimeout = 0;

        this.theme = new Theme(this._settings);
        this.island = new Island(this.theme);

        // Services.
        this.media = new MediaService();
        this.timer = new TimerService(this._settings);
        this.notes = new NotesStore();
        this.claude = new ClaudeService(this._settings);
        this.battery = new BatteryService();
        this.bluetooth = new BluetoothService();
        this.screenshots = new ScreenshotWatcher();

        // The open panel.
        this.panel = new OpenPanel(this._settings);
        this.panel.addTab(new HomeTab({media: this.media, theme: this.theme, openCalendar: () => this._openCalendar()}));
        const notifications = new NotificationsTab();
        notifications.onActivate = () => this.island.close();
        this.panel.addTab(notifications);
        this.panel.addTab(new NotesTab({store: this.notes}));
        this.panel.addTab(new ControlsTab({settings: this._settings, pickColor: () => this.pickColor()}));
        const claudeTab = new ClaudeTab({claude: this.claude, theme: this.theme, settings: this._settings,
            reopen: () => this.open('claude')});
        claudeTab.onBeforePortal = () => this.island.close();
        this.panel.addTab(claudeTab);
        this.panel.addTab(new TimerTab({timer: this.timer, theme: this.theme}));
        this.panel.addTab(new CaptureTab({close: () => this.island.close(), pickColor: () => this.pickColor(),
            screenshots: this.screenshots, settings: this._settings}));
        this.panel.connect('settings', () => {
            this.island.close();
            this._extension.openPreferences();
        });
        this.island.setOpenContent(this.panel);
        // Notes and Claude get a taller island, like on the Mac.
        this.panel.connect('tab-changed', (_p, tab) => this.island.setOpenExtra(['notes', 'claude'].includes(tab) ? 90 : 0));
        this.panel.show(this._settings.get_string('last-tab'));

        this.island.connect('activate', (_i, button) => this._onActivate(button));
        this.island.connect('scroll', (_i, direction) => this._onScroll(direction));
        this.island.connect('opened', () => this.panel.opened());
        this.island.connect('closed', () => {
            this.panel.closed();
            this._syncCompact();
        });

        // Activities.
        this.media.connectObject('changed', () => this._syncCompact(), 'artwork', () => {
            this.theme.artworkColor = this.media.artworkColor;
            this._syncCompact();
        }, 'track-changed', () => this._trackBanner(), this);
        this.timer.connectObject('changed', () => this._syncCompact(), 'tick', () => this._syncTimer(),
            'finished', () => this._timerFinished(), this);
        this.claude.connectObject('changed', () => this._syncCompact(), 'permission', () => this._permissionBanner(),
            'finished', (_c, info) => this._claudeFinished(info), this);
        this.battery.connectObject('plugged', () => this._batteryTransient(), 'low', () => this._lowBattery(), this);
        this.bluetooth.connectObject('connected', (_b, device) => this._bluetoothBanner(device), this);
        this.screenshots.connectObject('taken', (_w, file) => this._screenshotBanner(file), this);
        this.theme.connectObject('changed', () => this._syncCompact(), this);
        this._settings.connectObject('changed', (_s, key) => {
            if (key.startsWith('activity-'))
                this._syncCompact();
        }, this);

        new OsdInterceptor(this._injections, info => this._onOsd(info));
        this._banner = new BannerInterceptor((notification, check) => {
            if (check)
                return this._wantsNotification(notification);
            this._notificationBanner(notification);
            return true;
        });

        // Keyboard shortcuts.
        const mode = Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP;
        Main.wm.addKeybinding('quick-note-shortcut', this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, mode,
            () => this.quickNote());
        Main.wm.addKeybinding('color-picker-shortcut', this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, mode,
            () => this.pickColor());
        Main.wm.addKeybinding('toggle-island-shortcut', this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, mode,
            () => this.island.state === State.OPEN ? this.island.close() : this.open());

        this._syncCompact();
    }

    // MARK: Opening

    open(tab = null) {
        if (tab)
            this.panel.show(tab);
        this._dismissBanner();
        return this.island.open();
    }

    quickNote() {
        if (this.island.state === State.OPEN && this.panel.current === 'notes') {
            this.island.close();
            return;
        }
        this.panel.show('notes');
        if (this.open())
            this.panel.tab('notes').newNote('text');
    }

    _openCalendar() {
        this.island.close();
        Main.panel.statusArea.dateMenu?.menu.open();
    }

    _onActivate(button) {
        if (button === Clutter.BUTTON_SECONDARY || button === Clutter.BUTTON_MIDDLE ||
            this._settings.get_string('clock-click') === 'calendar') {
            // GNOME's calendar and notification list, as before.
            Main.panel.statusArea.dateMenu?.menu.toggle();
            return;
        }
        const banner = this._currentBanner;
        if (banner?.onClick) {
            const handled = banner.onClick();
            this._dismissBanner();
            if (handled !== false)
                return;
        }
        this.open(this._compactTab ?? null);
    }

    _onScroll(direction) {
        const player = this.media.current;
        if (!player || this._compactKind !== 'media')
            return;
        if (direction === Clutter.ScrollDirection.RIGHT)
            player.next();
        else if (direction === Clutter.ScrollDirection.LEFT)
            player.previous();
    }

    // MARK: Compact (around the clock)

    _enabled(activity) {
        return this._settings.get_boolean(`activity-${activity}`);
    }

    _syncCompact() {
        if (this._transient) {
            this.island.setCompact(this._transient.left, this._transient.right);
            this._compactTab = this._transient.tab ?? null;
            this._compactKind = 'transient';
            return;
        }
        let kind = null;
        if (this.claude.busy && this._enabled('claude'))
            kind = 'claude';
        else if (this.timer.active)
            kind = 'timer';
        else if (this.media.current?.playing && this._enabled('media'))
            kind = 'media';

        if (kind !== this._compactKind) {
            this._compactKind = kind;
            this._compactWidgets = null;
            if (kind === 'media') {
                const art = new Artwork(20, 6);
                const eq = new Equalizer(12);
                this._compactWidgets = {art, eq};
                this.island.setCompact(art, eq);
                this._compactTab = 'home';
            } else if (kind === 'timer') {
                const ring = new Ring(18, 2.5);
                const time = new St.Label({style_class: 'islet-compact-text islet-tnum', y_align: Clutter.ActorAlign.CENTER});
                this._compactWidgets = {ring, time};
                this.island.setCompact(ring, time);
                this._compactTab = 'timer';
            } else if (kind === 'claude') {
                const mark = icon('islet:claude', 16, 'islet-compact-claude');
                const eq = new Equalizer(10);
                eq.playing = true;
                this._compactWidgets = {mark, eq};
                this.island.setCompact(mark, eq);
                this._compactTab = 'claude';
            } else {
                this.island.setCompact(null, null);
                this._compactTab = null;
            }
        }
        const w = this._compactWidgets;
        if (kind === 'media') {
            w.art.setFile(this.media.artwork);
            w.eq.playing = true;
            w.eq.setColor(this.theme.accentCss);
        } else if (kind === 'timer') {
            this._syncTimer();
        } else if (kind === 'claude') {
            w.mark.set_style(`color: rgb(${CLAUDE_COLOR.join(',')});`);
            w.eq.setColor(`rgb(${CLAUDE_COLOR.join(',')})`);
        }
    }

    _syncTimer() {
        if (this._compactKind !== 'timer' || !this._compactWidgets)
            return;
        const {ring, time} = this._compactWidgets;
        const before = time.text.length;
        ring.setColor(TIMER_COLOR);
        ring.progress = this.timer.progress;
        time.text = formatDuration(this.timer.remaining);
        time.set_style(`color: rgb(${TIMER_COLOR.join(',')});`);
        time.opacity = this.timer.paused ? 140 : 255;
        if (time.text.length !== before)
            this.island.relayoutCompact();
    }

    /** Briefly replaces the compact content (volume, charging…). */
    _showTransient(left, right, duration, tab = null) {
        if (this._transientTimeout)
            GLib.source_remove(this._transientTimeout);
        this._transient = {left, right, tab};
        this._compactKind = 'transient';
        this._syncCompact();
        this._transientTimeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, duration, () => {
            this._transientTimeout = 0;
            this._transient = null;
            this._compactKind = 'stale'; // rebuilt
            this._syncCompact();
            return GLib.SOURCE_REMOVE;
        });
    }

    // MARK: OSD

    _onOsd(info) {
        const key = {volume: 'volume', microphone: 'volume', brightness: 'brightness', keyboard: 'brightness'}[info.kind];
        if (!this._settings.get_boolean('replace-osd') || !this._enabled(key))
            return false;
        if (this.island.state === State.OPEN || !Main.panel.visible || Main.layoutManager.primaryMonitor?.inFullscreen)
            return false;
        const value = info.level / info.maxLevel;
        // Keep the same widgets while keys are held: only the level moves.
        if (this._transient?.osd === info.kind && this._transientTimeout) {
            this._transient.bar.value = info.level;
            this._transient.image.gicon = info.icon;
            this._transient.bar.setColor(info.level > 1 ? 'rgb(255,159,10)' : this.theme.accentCss);
            GLib.source_remove(this._transientTimeout);
            this._transientTimeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1600, () => {
                this._transientTimeout = 0;
                this._transient = null;
                this._compactKind = 'stale';
                this._syncCompact();
                return GLib.SOURCE_REMOVE;
            });
            return true;
        }
        const image = new St.Icon({gicon: info.icon, icon_size: 16, style_class: 'islet-compact-icon', y_align: Clutter.ActorAlign.CENTER});
        const bar = new LevelBar(56);
        bar.setColor(info.level > 1 ? 'rgb(255,159,10)' : this.theme.accentCss);
        bar.value = 0;
        this._showTransient(image, bar, 1600, 'controls');
        this._transient.osd = info.kind;
        this._transient.bar = bar;
        this._transient.image = image;
        // Animate from empty on first show.
        if (this._osdIdle)
            GLib.source_remove(this._osdIdle);
        this._osdIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._osdIdle = 0;
            if (bar.get_stage())
                bar.value = Math.min(1, value);
            return GLib.SOURCE_REMOVE;
        });
        return true;
    }

    // MARK: Banners

    /**
     * Queues a banner. Urgent banners replace the current one.
     *
     * @param {object} banner - {build: () => actor, duration, onClick, width, height, urgent, sticky}
     */
    _queueBanner(banner) {
        if (this.island.state === State.OPEN && !banner.whenOpen)
            return;
        if (banner.urgent || !this._currentBanner) {
            this._banners.unshift(banner);
            this._nextBanner();
        } else {
            this._banners.push(banner);
        }
    }

    _nextBanner() {
        if (this._bannerTimeout) {
            GLib.source_remove(this._bannerTimeout);
            this._bannerTimeout = 0;
        }
        const banner = this._banners.shift();
        this._currentBanner = banner ?? null;
        if (!banner) {
            this.island.hideBanner();
            return;
        }
        this.island.showBanner(banner.build(), banner.width ?? BANNER_WIDTH, banner.height ?? BANNER_HEIGHT);
        if (!banner.sticky) {
            this._bannerTimeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, banner.duration ?? 4000, () => {
                this._bannerTimeout = 0;
                // Keep it while the pointer rests on it.
                if (this.island.hover && this.island.state === State.BANNER) {
                    this._bannerTimeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
                        this._bannerTimeout = 0;
                        this._nextBanner();
                        return GLib.SOURCE_REMOVE;
                    });
                    return GLib.SOURCE_REMOVE;
                }
                this._nextBanner();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _dismissBanner() {
        if (!this._currentBanner)
            return;
        this._nextBanner();
    }

    _wantsNotification(notification) {
        if (!this._enabled('notifications') || !this._settings.get_boolean('replace-banners'))
            return false;
        if (!Main.panel.visible || this.island.state === State.OPEN)
            return false;
        // Critical notifications (low battery from GNOME, alarms) keep GNOME's banner, which can expand.
        return notification.urgency !== 3;
    }

    _notificationBanner(notification) {
        this._queueBanner({
            duration: 5000,
            urgent: false,
            build: () => {
                const gicon = notification.gicon ?? notification.source?.icon ?? null;
                const image = new St.Icon({style_class: 'islet-banner-icon', icon_size: 34, y_align: Clutter.ActorAlign.CENTER});
                if (gicon)
                    image.gicon = gicon;
                else
                    image.icon_name = 'dialog-information-symbolic';
                const body = (notification.body ?? '').replace(/\s+/g, ' ').trim();
                const title = notification.title || notification.source?.title || '';
                const app = notification.source?.title && notification.source.title !== title ? notification.source.title : null;
                const content = bannerContent(image, title, body || app);
                if (app && body)
                    content.add_child(label(app, 'islet-banner-app'));
                return content;
            },
            onClick: () => {
                try {
                    notification.activate();
                } catch {
                    // Gone already.
                }
            },
        });
    }

    _trackBanner() {
        if (!this._enabled('media') || !this._settings.get_boolean('track-preview') || this.island.state === State.OPEN)
            return;
        const player = this.media.current;
        if (!player)
            return;
        // Replace a previous song's banner rather than queueing it.
        this._banners = this._banners.filter(b => b.kind !== 'track');
        const banner = {
            kind: 'track',
            duration: 3500,
            urgent: this._currentBanner?.kind === 'track',
            build: () => {
                const art = new Artwork(42, 10);
                art.setFile(this.media.artwork);
                const eq = new Equalizer(16);
                eq.playing = true;
                eq.setColor(this.theme.accentCss);
                const content = bannerContent(art, player.title, player.artist, eq);
                // The cover often arrives a moment after the title.
                this.media.connectObject('artwork', () => art.setFile(this.media.artwork), content);
                content.connect('destroy', () => this.media.disconnectObject(content));
                return content;
            },
            onClick: () => {
                this.open('home');
            },
        };
        this._queueBanner(banner);
    }

    _timerFinished() {
        try {
            global.display.get_sound_player().play_from_theme('complete', _('Timer finished'), null);
        } catch {
            // No sound theme.
        }
        this._queueBanner({
            urgent: true,
            duration: 10000,
            build: () => {
                const bell = icon('islet:timer', 24, 'islet-banner-symbol');
                bell.set_style(`color: rgb(${TIMER_COLOR.join(',')});`);
                const again = textButton(_('+1 min'), () => {
                    this.timer.addMinute();
                    this._dismissBanner();
                }, 'islet-chip');
                const content = bannerContent(bell, _('Timer finished'), _('Time’s up.'), again);
                // A little shake.
                bell.set_pivot_point(0.5, 0.2);
                if (St.Settings.get().enable_animations) {
                    bell.rotation_angle_z = -14;
                    bell.ease({rotation_angle_z: 14, duration: 110, repeatCount: 7, autoReverse: true,
                        mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
                        onStopped: () => {
                            bell.rotation_angle_z = 0;
                        }});
                }
                return content;
            },
            onClick: () => this.open('timer'),
        });
    }

    _batteryTransient() {
        if (!this._enabled('battery') || this.island.state === State.OPEN)
            return;
        const image = icon(this.battery.percentage >= 100 ? 'battery-level-100-charged-symbolic' : 'battery-good-charging-symbolic',
            16, 'islet-compact-icon');
        image.set_style('color: #57e389;');
        const text = new St.Label({text: `${this.battery.percentage} %`, style_class: 'islet-compact-text islet-tnum',
            y_align: Clutter.ActorAlign.CENTER});
        text.set_style('color: #57e389;');
        this._showTransient(image, text, 3000);
    }

    _lowBattery() {
        if (!this._enabled('battery'))
            return;
        this._queueBanner({
            urgent: true,
            duration: 6000,
            build: () => {
                const image = icon('battery-caution-symbolic', 26, 'islet-banner-symbol');
                image.set_style('color: #ff7b63;');
                return bannerContent(image, _('Low battery'), _('%d %% remaining').format(this.battery.percentage));
            },
        });
    }

    _bluetoothBanner(device) {
        if (!this._enabled('bluetooth'))
            return;
        this._queueBanner({
            duration: 3500,
            build: () => {
                const image = icon(device.icon, 26, 'islet-banner-symbol');
                if (St.Settings.get().enable_animations) {
                    image.scale_x = image.scale_y = 0.4;
                    image.set_pivot_point(0.5, 0.5);
                    image.ease({scale_x: 1, scale_y: 1, duration: 450, mode: Clutter.AnimationMode.EASE_OUT_BACK});
                }
                const battery = device.battery !== null ? label(`${device.battery} %`, 'islet-banner-app islet-tnum') : null;
                return bannerContent(image, device.name, _('Connected'), battery);
            },
            onClick: () => this.open('controls'),
        });
    }

    _screenshotBanner(file) {
        if (!this._enabled('screenshot'))
            return;
        this._queueBanner({
            duration: 4500,
            build: () => {
                const isImage = /\.(png|jpe?g)$/i.test(file.get_basename());
                const thumb = new Artwork(44, 8, isImage ? 'image-x-generic-symbolic' : 'camera-video-symbolic');
                thumb.setFile(isImage ? file : null);
                if (St.Settings.get().enable_animations) {
                    // It drops into the island.
                    thumb.translation_y = -30;
                    thumb.opacity = 0;
                    thumb.ease({translation_y: 0, opacity: 255, duration: 420, mode: Clutter.AnimationMode.EASE_OUT_BACK});
                }
                return bannerContent(thumb, isImage ? _('Screenshot saved') : _('Recording saved'), file.get_basename());
            },
            onClick: () => {
                try {
                    Gio.AppInfo.launch_default_for_uri(file.get_uri(), global.create_app_launch_context(0, -1));
                } catch {
                    // No viewer.
                }
            },
        });
    }

    _claudeFinished({text, failed}) {
        if (!this._enabled('claude') || this.island.state === State.OPEN)
            return;
        const preview = text.replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
        this._queueBanner({
            duration: 6000,
            build: () => {
                const mark = icon('islet:claude', 24, 'islet-banner-symbol');
                mark.set_style(`color: rgb(${CLAUDE_COLOR.join(',')});`);
                return bannerContent(mark, failed ? _('Claude could not finish') : _('Claude answered'), preview.slice(0, 140));
            },
            onClick: () => this.open('claude'),
        });
    }

    _permissionBanner() {
        // Drop any stale permission banner.
        this._banners = this._banners.filter(b => b.kind !== 'permission');
        if (this._currentBanner?.kind === 'permission')
            this._dismissBanner();
        const p = this.claude.permission;
        if (!p || this.island.state === State.OPEN || !this._enabled('claude'))
            return;
        this._queueBanner({
            kind: 'permission',
            urgent: true,
            sticky: true,
            width: 420,
            build: () => {
                const mark = icon('islet:claude', 24, 'islet-banner-symbol');
                mark.set_style(`color: rgb(${CLAUDE_COLOR.join(',')});`);
                const buttons = new St.BoxLayout({style_class: 'islet-banner-buttons', y_align: Clutter.ActorAlign.CENTER});
                buttons.add_child(textButton(_('Deny'), () => this.claude.deny(), 'islet-chip islet-chip-dark'));
                const allow = textButton(_('Allow'), () => this.claude.allow(false), 'islet-chip islet-chip-accent');
                allow.set_style(`background-color: rgb(${CLAUDE_COLOR.join(',')});`);
                buttons.add_child(allow);
                return bannerContent(mark, p.title, p.detail || p.preview.split('\n')[0], buttons);
            },
            onClick: () => this.open('claude'),
        });
    }

    _colorBanner(rgb, text) {
        this._queueBanner({
            urgent: true,
            duration: 2500,
            whenOpen: false,
            build: () => {
                const swatch = new St.Widget({style_class: 'islet-banner-swatch'});
                swatch.set_style(`background-color: ${hex(rgb)};`);
                return bannerContent(swatch, text, _('Copied to the clipboard'));
            },
        });
    }

    // MARK: Eyedropper

    async pickColor() {
        if (this._picking)
            return;
        this._picking = true;
        const wasOpen = this.island.state === State.OPEN;
        const tab = this.panel.current;
        this.island.close();
        try {
            const rgb = await pickColor();
            if (!rgb)
                return;
            const history = this._settings.get_strv('color-history').filter(h => h !== hex(rgb));
            this._settings.set_strv('color-history', [hex(rgb), ...history].slice(0, 12));
            const text = formatColor(rgb, this._settings.get_string('color-format'));
            St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
            if (wasOpen)
                this.open(tab);
            else
                this._colorBanner(rgb, text);
        } finally {
            this._picking = false;
        }
    }

    // MARK: Teardown

    destroy() {
        Main.wm.removeKeybinding('quick-note-shortcut');
        Main.wm.removeKeybinding('color-picker-shortcut');
        Main.wm.removeKeybinding('toggle-island-shortcut');
        if (this._bannerTimeout)
            GLib.source_remove(this._bannerTimeout);
        if (this._transientTimeout)
            GLib.source_remove(this._transientTimeout);
        if (this._osdIdle)
            GLib.source_remove(this._osdIdle);
        this._injections.clear();
        this._banner.destroy();
        this.island.close();
        for (const service of [this.media, this.timer, this.claude, this.battery, this.bluetooth, this.screenshots, this.theme])
            service.disconnectObject(this);
        this._settings.disconnectObject(this);
        this.island.destroy(); // destroys the panel and its tabs
        this.media.destroy();
        this.timer.destroy();
        this.notes.destroy();
        this.claude.destroy();
        this.battery.destroy();
        this.bluetooth.destroy();
        this.screenshots.destroy();
        this.theme.destroy();
        this._settings = null;
    }
}
