// SPDX-License-Identifier: MIT
// Development only, never loaded in normal use: when GNOME Shell starts with
// ISLET_SELFTEST=<folder>, every island state is shown in turn and saved as a PNG
// in that folder, then the shell quits. The CI runs this in a headless GNOME Shell.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import Cairo from 'cairo';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import Gettext from 'gettext';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {describeTool} from './claude.js';
import {Controller} from './controller.js';

Gio._promisify(Shell.Screenshot.prototype, 'screenshot_area');
Gio._promisify(Shell.Screenshot.prototype, 'screenshot');

const wait = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));

class FakePlayer extends EventEmitter {
    constructor() {
        super();
        this.busName = 'org.mpris.MediaPlayer2.fake';
        this.identity = 'Spotify';
        this.title = 'Midnight City';
        this.artist = 'M83';
        this.album = 'Hurry Up, We’re Dreaming';
        this.status = 'Playing';
        this.length = 243e6;
        this.position = 87e6;
        this.canNext = true;
        this.canPrevious = true;
        this.canSeek = true;
    }

    get playing() {
        return this.status === 'Playing';
    }

    refreshPosition() {}
    playPause() {}
    next() {}
    previous() {}
    seek() {}
    raise() {}
}

/** A gradient "album cover" so artwork rendering can be checked. */
function makeCover(dir) {
    const path = `${dir}/cover.png`;
    const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, 300, 300);
    const cr = new Cairo.Context(surface);
    const gradient = new Cairo.LinearGradient(0, 0, 300, 300);
    gradient.addColorStopRGB(0, 0.47, 0.2, 0.85);
    gradient.addColorStopRGB(1, 0.95, 0.35, 0.45);
    cr.setSource(gradient);
    cr.paint();
    cr.setSourceRGBA(1, 1, 1, 0.85);
    cr.arc(150, 150, 70, 0, 2 * Math.PI);
    cr.fill();
    cr.$dispose();
    surface.writeToPNG(path);
    return Gio.File.new_for_path(path);
}

export async function run(controller, dir) {
    GLib.mkdir_with_parents(dir, 0o755);
    const log = [];
    const note = message => {
        log.push(message);
        console.log(`Islet selftest: ${message}`);
    };
    const scaleOf = () => St.ThemeContext.get_for_stage(global.stage).scale_factor;
    let scale = scaleOf();
    const monitor = Main.layoutManager.primaryMonitor;

    const shot = async (name, height = 140) => {
        await wait(900);
        const width = Math.round(900 * scale);
        const x = Math.round(monitor.x + (monitor.width - width) / 2);
        const file = Gio.File.new_for_path(`${dir}/${name}.png`);
        const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
        try {
            await new Shell.Screenshot().screenshot_area(x, monitor.y, width, Math.round(height * scale), stream);
        } catch (e) {
            note(`screenshot ${name} failed: ${e.message}`);
        }
        stream.close(null);
        const island = controller._extension._controller?.island ?? controller.island;
        note(`shot ${name} (island ${island.state})`);
    };

    const step = async (name, fn) => {
        try {
            await fn();
        } catch (e) {
            note(`FAILED ${name}: ${e.message}\n${e.stack}`);
        }
    };

    try {
        // HiDPI run (README screenshots): the whole shell drawn at twice the size.
        const wanted = Number(GLib.getenv('ISLET_SCALE') || 1);
        if (wanted > 1)
            St.ThemeContext.get_for_stage(global.stage).scale_factor = wanted;
        await wait(2500);
        Main.overview.hide();
        await wait(1200);
        scale = scaleOf();
        note(`GNOME Shell ${Config.PACKAGE_VERSION}, scale ${scale}, monitor ${monitor.width}x${monitor.height}`);
        note(`language ${GLib.get_language_names().join(',')}: “Home” → “${_('Home')}”, ` +
            `locale dir ${GLib.file_test(`${controller._extension.path}/locale/fr/LC_MESSAGES/islet.mo`, GLib.FileTest.EXISTS)}, ` +
            `LANGUAGE=${GLib.getenv('LANGUAGE')} LC_ALL=${GLib.getenv('LC_ALL')} LC_MESSAGES=${GLib.getenv('LC_MESSAGES')}, ` +
            `dgettext islet “${Gettext.dgettext('islet', 'Home')}”, gnome-shell “${Gettext.dgettext('gnome-shell', 'Settings')}”, ` +
            `setlocale ${Gettext.setlocale(Gettext.LocaleCategory.MESSAGES, null)}`);
        // GNOME's own start-up notifications (privileged user…) would sit in the way.
        for (const source of Main.messageTray.getSources()) {
            for (const n of [...source.notifications])
                n.destroy();
        }
        controller._banners = [];
        controller._dismissBanner();
        await wait(800);
        await shot('01-idle', 60);

        controller.island.debug = true;
        // GNOME turns animations off with software rendering (as in the CI):
        // the self-test wants the animated paths.
        note(`animations ${St.Settings.get().enable_animations}`);
        St.Settings.get().uninhibit_animations?.();
        note(`animations now ${St.Settings.get().enable_animations}`);
        const backend = global.stage.context?.get_backend?.() ?? Clutter.get_default_backend();
        const seat = backend.get_default_seat();
        const pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const t = () => GLib.get_monotonic_time();
        const click = async (x, y, button = Clutter.BUTTON_PRIMARY) => {
            pointer.notify_absolute_motion(t(), x, y);
            await wait(120);
            pointer.notify_button(t(), button, Clutter.ButtonState.PRESSED);
            await wait(60);
            pointer.notify_button(t(), button, Clutter.ButtonState.RELEASED);
            await wait(700);
        };
        const clickActor = async actor => {
            const [x, y] = actor.get_transformed_position();
            const [w, h] = actor.get_transformed_size();
            await click(x + w / 2, y + h / 2);
        };
        const key = async (...keyvals) => {
            for (const k of keyvals)
                keyboard.notify_keyval(t(), k, Clutter.KeyState.PRESSED);
            for (const k of [...keyvals].reverse())
                keyboard.notify_keyval(t(), k, Clutter.KeyState.RELEASED);
            await wait(500);
        };
        const expect = (what, ok) => note(`${ok ? 'ok' : 'FAILED'}: ${what}`);
        const waitFor = async (check, ms = 5000) => {
            for (let elapsed = 0; elapsed < ms && !check(); elapsed += 100)
                await wait(100);
            return check();
        };

        // Real input: hover, click to open, click outside to close, right click.
        await step('input', async () => {
            const clock = Main.panel.statusArea.dateMenu._clockDisplay;
            const [cx, cy] = clock.get_transformed_position();
            const [cw, ch] = clock.get_transformed_size();
            const center = [cx + cw / 2, cy + ch / 2];

            // A new virtual pointer's first motion makes no crossing: move it once first.
            pointer.notify_absolute_motion(t(), monitor.x + 300, monitor.y + 500);
            await wait(300);
            pointer.notify_absolute_motion(t(), center[0] - 40, center[1]);
            await wait(150);
            pointer.notify_absolute_motion(t(), ...center);
            await wait(400);
            note(`hover: island ${controller.island.hover}, island at ${controller.island.get_transformed_position()} ` +
                `${controller.island.get_transformed_size()}, clock at ${[cx, cy, cw, ch]}`);
            if (controller.island.state === 'idle')
                expect('hovering shows the island around the clock', controller.island._peek && controller.island._compactLayer.visible);
            expect(`hovering swells the island (scale ${controller.island.scale_x.toFixed(3)})`, controller.island.scale_x > 1.03);
            await shot('01b-idle-hover', 60);

            await click(...center);
            expect('a click on the clock opens the island', controller.island.state === 'open');
            await click(monitor.x + 200, monitor.y + 700);
            expect('a click outside closes it', controller.island.state !== 'open');

            await click(...center, Clutter.BUTTON_SECONDARY);
            const menu = Main.panel.statusArea.dateMenu.menu;
            expect('a right click opens GNOME’s calendar', menu.isOpen);
            menu.close();
            await wait(500);

            // Quick note shortcut, typing, Escape.
            await key(Clutter.KEY_Control_L, Clutter.KEY_Alt_L, Clutter.KEY_n);
            expect('Ctrl+Alt+N opens a quick note', controller.island.state === 'open' && controller.panel.current === 'notes');
            for (const c of 'Hello')
                await key(c.charCodeAt(0));
            const typed = controller.notes.notes[0]?.text ?? '';
            note(`key focus: ${global.stage.get_key_focus()}`);
            expect(`typing goes into the note (“${typed}”)`, typed === 'Hello');
            await key(Clutter.KEY_Escape);
            expect('Escape closes the island (typing in a note)', controller.island.state !== 'open');
            controller.island.close();
            await wait(400);
            await click(...center);
            await key(Clutter.KEY_Escape);
            expect('Escape closes the island (no text field)', controller.island.state !== 'open');
            controller.island.close();
            controller.notes.remove(controller.notes.notes[0]);
            pointer.notify_absolute_motion(t(), monitor.x + 300, monitor.y + 600);
            await wait(300);
        });

        // Now playing: the fake MPRIS player started by the CI, or an injected one.
        const cover = makeCover(dir);
        await step('media', async () => {
            const media = controller.media;
            const real = await waitFor(() => media.current?.busName?.endsWith('isletTest'), 6000);
            expect('the MPRIS player is found on the bus', real);
            if (!real) {
                media.current = new FakePlayer();
                media._setArtwork(cover);
            }
            await waitFor(() => media.artwork, 3000);
            media.emit('changed');
            note(`player: “${media.current.title}” by ${media.current.artist}, ${media.current.status}, ` +
                `position ${Math.round(media.current.position / 1e6)} s of ${Math.round(media.current.length / 1e6)} s`);
            expect('the position is sensible', media.current.position >= 0 && media.current.position <= media.current.length);
            await shot('02-compact-media', 60);
            media.emit('track-changed');
            await shot('03-banner-track', 110);
            controller._dismissBanner();
        });

        // Clicks inside the open island.
        await step('clicks', async () => {
            const media = controller.media;
            controller.open('home');
            await wait(800);
            const home = controller.panel.tab('home')._player;
            const before = media.current.status;
            {
                const [px, py] = home._play.get_transformed_position();
                const picked = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, px + 23, py + 23);
                const chain = [];
                for (let a = picked; a && chain.length < 8; a = a.get_parent())
                    chain.push(`${a.constructor.name}.${a.style_class ?? ''}`);
                note(`picked at the play button: ${chain.join(' < ')}`);
            }
            let clicked = 0;
            home._play.connectObject('clicked', () => clicked++, home);
            await clickActor(home._play);
            await waitFor(() => media.current.status !== before, 3000);
            note(`play button clicked ${clicked} time(s), reactive ${home._play.reactive}, mapped ${home._play.mapped}, ` +
                `at ${home._play.get_transformed_position()} ${home._play.get_transformed_size()}, player ready ${Boolean(media.current._player)}`);
            if (media.current.status === before) {
                media.current.playPause();
                await waitFor(() => media.current.status !== before, 3000);
                note(`direct playPause: ${before} → ${media.current.status}`);
            }
            expect(`play/pause works (${before} → ${media.current.status})`, media.current.status !== before);
            const title = media.current.title;
            await clickActor(home._next);
            await waitFor(() => media.current.title !== title, 3000);
            expect(`next works (“${title}” → “${media.current.title}”)`, media.current.title !== title);
            expect(`elapsed time reads ${home._elapsed.text} / ${home._duration.text}`,
                /^\d+:\d\d$/.test(home._elapsed.text) && /^\d+:\d\d$/.test(home._duration.text));
            if (media.current.status !== 'Playing')
                await clickActor(home._play);

            // A song change the player doesn't announce: opening the island reads it again.
            controller.island.close();
            await wait(400);
            Gio.DBus.session.call(media.current.busName, '/org/mpris/MediaPlayer2', 'org.mpris.MediaPlayer2.Player',
                'IsletSilentNext', null, null, Gio.DBusCallFlags.NONE, -1, null, null);
            await wait(400);
            controller.open('home');
            await waitFor(() => home._duration.text === '5:30', 3000);
            expect(`opening the island shows the real song (“${media.current.title}”, ${home._elapsed.text} / ${home._duration.text})`,
                home._duration.text === '5:30' && /^0:4\d$/.test(home._elapsed.text));

            controller.open('timer');
            await wait(700);
            const timerTab = controller.panel.tab('timer');
            await clickActor(timerTab.presets[2]); // 5 min
            const remaining = controller.timer.remaining;
            expect(`a preset starts the timer (${remaining} s, shows ${timerTab._time.text})`,
                remaining > 290 && remaining <= 300 && /^[45]:\d\d$/.test(timerTab._time.text));
            controller.timer.cancel();

            controller.open('notes');
            await wait(700);
            const notes = controller.panel.tab('notes');
            const sketch = controller.notes.create('sketch');
            notes._select(sketch);
            await wait(500);
            await clickActor(notes._widthButtons.get(8));
            const canvas = notes._canvas;
            expect(`the thick brush is chosen (pen ${canvas.penWidth}, canvas ${Math.round(canvas.allocation.get_width())} px wide)`,
                canvas.penWidth === 8 && canvas.allocation.get_width() > 150);
            const [x0, y0] = canvas.get_transformed_position();
            pointer.notify_absolute_motion(t(), x0 + 40, y0 + 40);
            await wait(100);
            pointer.notify_button(t(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
            for (let i = 1; i <= 12; i++) {
                pointer.notify_absolute_motion(t(), x0 + 40 + i * 12, y0 + 40 + i * 4);
                await wait(16);
            }
            pointer.notify_button(t(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
            await wait(400);
            const stroke = sketch.strokes.at(-1);
            expect(`dragging draws one stroke (${sketch.strokes.length}, width ${stroke?.width})`,
                sketch.strokes.length === 1 && Math.abs(stroke.width - 8 / 400) < 1e-6 && stroke.points.length > 4);
            await shot('11-drawn', 430);
            controller.notes.remove(sketch);
            controller.island.close();
            await wait(500);

            // Eyedropper: GNOME's picker, then the desktop must still respond.
            const picking = controller.pickColor();
            await wait(800);
            await click(monitor.x + 300, monitor.y + 600);
            await picking;
            const history = controller._settings.get_strv('color-history');
            expect(`the eyedropper picks a colour (${history[0]})`, /^#[0-9A-F]{6}$/.test(history[0] ?? ''));
            await wait(800);
            controller._dismissBanner();
            await wait(500);
            const clock = Main.panel.statusArea.dateMenu._clockDisplay;
            await clickActor(clock);
            expect('the desktop still answers after the eyedropper', controller.island.state === 'open');
            controller.island.close();
            await wait(400);
        });

        // Polish: stability, shadow, equaliser, copy, eyedropper panels, Claude menu, calendar.
        await step('polish', async () => {
            const island = controller.island;
            // While opening, the content's centre must not move (no shiver).
            island.close();
            await wait(800);
            // Measured on every frame actually painted.
            const centres = [];
            const sampler = global.stage.connect('after-paint', () => {
                if (island._openLayer.visible) {
                    const box = island._openLayer.get_transformed_extents();
                    centres.push(box.get_x() + box.get_width() / 2);
                }
            });
            controller.open('timer');
            await wait(900);
            global.stage.disconnect(sampler);
            const rounded = centres.map(c => Math.round(c));
            note(`open centres: ${rounded.filter((c, i) => i === 0 || c !== rounded[i - 1]).join(' → ')} (island ${island.state}, width ${island._openLayer.width})`);
            const spread = centres.length ? Math.max(...centres) - Math.min(...centres) : 0;
            expect(`the open content stays put while the island opens (${centres.length} samples, drift ${spread.toFixed(2)} px)`,
                centres.length > 5 && spread <= 1);
            island.close();
            await waitFor(() => !island._spring.running, 3000);
            await wait(200);
            expect('no shadow left once closed', !island._shadow.visible);

            // Equaliser keeps dancing.
            const media = controller.media;
            if (media.current?.playing && controller._compactWidgets?.eq) {
                const bar = controller._compactWidgets.eq._bars[0];
                const a1 = bar.scale_y;
                await wait(250);
                const a2 = bar.scale_y;
                expect(`the equaliser moves (${a1.toFixed(2)} → ${a2.toFixed(2)})`, Math.abs(a1 - a2) > 0.01);
            }

            // Eyedropper panel in Capture: formats and recent colours.
            controller._settings.set_strv('color-history', ['#3584E4', '#E62D42', '#3A944A']);
            controller.open('capture');
            await wait(700);
            const capture = controller.panel.tab('capture')._eyedropper;
            {
                const w = a => `${Math.round(a.allocation.get_width())}`;
                const hexLabel = capture._formatButtons.hex.child.get_last_child();
                expect(`the colour code is laid out (${w(capture._code)} px)`, capture._code.allocation.get_width() > 40 &&
                    capture._code.get_parent().allocation.get_width() < 1000);
                note(`eyedropper: panel ${w(capture.actor)}, code “${capture._code.child.text}” ${w(capture._code)}/${w(capture._code.child)}, ` +
                    `hex “${hexLabel.text}” ${w(capture._formatButtons.hex)}/${w(hexLabel)}, text box ${w(capture._code.get_parent())}, ` +
                    `code opacity ${capture._code.child.opacity} visible ${capture._code.child.visible}`);
            }
            await clickActor(capture._formatButtons.rgb);
            expect(`format chips work (${controller._settings.get_string('color-format')}, shows ${capture._code.child.text})`,
                controller._settings.get_string('color-format') === 'rgb' && capture._code.child.text.startsWith('rgb('));
            await clickActor(capture._history.get_child_at_index(0));
            const history = controller._settings.get_strv('color-history');
            expect(`a recent colour becomes current (${history[0]})`, history[0] === '#E62D42');
            expect('copying is confirmed on the swatch', capture._swatch.has_style_class_name('islet-copied'));
            await shot('12-capture-eyedropper', 340);
            controller._settings.reset('color-format');

            // Claude menu.
            controller.open('claude');
            await wait(700);
            const claudeTab = controller.panel.tab('claude');
            // Let the account check started by the tab finish (no Claude Code in the CI).
            await waitFor(() => !['checking', 'signing-in'].includes(claudeTab._claude.account), 5000);
            claudeTab._claude.account = 'ready';
            claudeTab._claude.emit('account');
            await wait(400); // the input row was just shown: laid out on the next frame
            note(`claude: account ${claudeTab._claude.account}, input ${claudeTab._input.visible}, ` +
                `button mapped ${claudeTab._optionsButton.mapped} at ${claudeTab._optionsButton.get_transformed_position()}`);
            await clickActor(claudeTab._optionsButton);
            await wait(400);
            expect('the Claude menu opens', claudeTab._options.visible);
            const haiku = claudeTab._chipRows[0].get_child_at_index(2);
            await clickActor(haiku);
            expect(`choosing a model works (${controller._settings.get_string('claude-model')})`,
                controller._settings.get_string('claude-model') === 'claude-haiku-5-5');
            await shot('13-claude-menu', 430);
            controller._settings.reset('claude-model');
            claudeTab._toggleOptions(false);

            // Calendar: next week, a day.
            controller.open('home');
            await wait(700);
            const agenda = controller.panel.tab('home')._agenda;
            const before = agenda._selected.getTime();
            const next = agenda.actor.get_first_child().get_child_at_index(2);
            await clickActor(next);
            expect('the next-week arrow moves a week', Math.round((agenda._selected.getTime() - before) / 864e5) === 7);
            const thursday = agenda._week.get_child_at_index(3).get_child_at_index(1);
            await clickActor(thursday);
            expect(`a click on a day selects it (${agenda._selected.toDateString()})`, thursday.has_style_class_name('islet-day-selected') ||
                agenda._week.get_child_at_index(3).get_child_at_index(1).has_style_class_name('islet-day-selected'));
            await shot('14-calendar-next-week', 340);
            island.close();
            await wait(500);
            expect('closing brings the calendar back to today', agenda._selected.toDateString() === new Date().toDateString());

            // Copying a sketch: the whole drawing, even below the visible page.
            controller.open('notes');
            await wait(600);
            const notesTab = controller.panel.tab('notes');
            const tall = controller.notes.create('sketch');
            tall.strokes = [{tool: 'pen', color: [0, 0, 0], width: 4 / 400, points: [[0.1, 0.1, 1], [0.5, 1.4, 1]]}];
            notesTab._select(tall);
            await wait(400);
            const copyButton = notesTab._toolbar.get_children().find(b => b.accessible_name === _('Copy'));
            await clickActor(copyButton);
            const size = notesTab.lastCopy;
            expect(`a copied sketch holds the whole drawing (${size?.width}×${size?.height})`, size && size.height >= size.width * 1.4);
            expect('the copy button confirms', copyButton.has_style_class_name('islet-copied'));
            controller.notes.remove(tall);
            island.close();
            await wait(500);
        });

        // Liquid Glass, over a colourful window.
        await step('glass', async () => {
            const backdrop = new St.BoxLayout({style_class: 'islet-test-backdrop', ...{x: monitor.x + (monitor.width - 1100 * scale) / 2, y: monitor.y},
                width: 1100 * scale, height: 520 * scale});
            backdrop.set_style(`background-gradient-direction: horizontal; background-gradient-start: #ff5f6d; background-gradient-end: #2193b0;`);
            const colors = ['#ffd200', '#00c9a7', '#845ec2', '#ff6f91', '#ffc75f', '#f9f871'];
            for (let i = 0; i < 6; i++) {
                const stripe = new St.Widget({width: 140 * scale, height: 520 * scale});
                stripe.set_style(`background-color: ${colors[i]}; margin-left: ${40 * scale}px;`);
                stripe.rotation_angle_z = 0;
                backdrop.add_child(stripe);
            }
            const words = new St.Label({text: 'Liquid Glass', x: 120 * scale, y: 160 * scale});
            words.set_style(`font-size: ${64 * scale}px; font-weight: 800; color: white;`);
            const group = new St.Widget({x: 0, y: 0});
            group.add_child(backdrop);
            group.add_child(words);
            words.set_position(backdrop.x + 300 * scale, 150 * scale);
            global.window_group.add_child(group);
            // From another process, like the preferences window does.
            const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
            launcher.setenv('GSETTINGS_SCHEMA_DIR', `${controller._extension.path}/schemas`, true);
            launcher.spawnv(['gsettings', 'set', 'org.gnome.shell.extensions.islet', 'material', 'glass']).wait(null);
            await waitFor(() => controller.theme.glass, 3000);
            expect('the setting from another process reaches the island', controller.theme.glass && controller.island._glassOn);
            note(`running version recorded: ${controller._settings.get_string('running-version')}`);
            await wait(600);
            const island = controller.island;
            expect('Liquid Glass is available', island._glass.available);
            controller.open('home');
            await wait(1300);
            expect(`the glass shows (${island._glass.actor.width}×${island._glass.actor.height}, opacity ${island._glass.actor.opacity})`,
                island._glass.actor.visible && island._glass.actor.opacity > 200);
            await shot('15-glass-home', 340);
            const [gx, gy] = island.get_transformed_position();
            const [gw, gh] = island.get_transformed_size();
            pointer.notify_absolute_motion(t(), gx + gw - 30 * scale, gy + gh - 30 * scale);
            await wait(700);
            await shot('15b-glass-light-follows', 340);
            controller.open('notes');
            await wait(900);
            await shot('15c-glass-notes', 430);
            controller._settings.set_string('theme', 'light');
            controller.open('home');
            await wait(900);
            await shot('16-glass-light-theme', 340);
            controller._settings.reset('theme');
            island.close();
            await wait(800);
            controller._bluetoothBanner({name: 'AirPods Pro', icon: 'audio-headphones-symbolic', battery: 92});
            await wait(1000);
            await shot('17-glass-banner', 110);
            controller._dismissBanner();
            await wait(800);
            expect('no glass left once closed', !island._glass.actor.visible);
            controller._settings.reset('material');
            group.destroy();
            pointer.notify_absolute_motion(t(), monitor.x + 300, monitor.y + 600);
            await wait(300);
        });

                // Volume OSD (routed to the island).
        await step('osd', async () => {
            await wait(600);
            const icon = Gio.ThemedIcon.new('audio-volume-medium-symbolic');
            const osd = Main.osdWindowManager;
            if (osd.showAll)
                osd.showAll(icon, null, 0.62, 1);
            else
                osd.show(-1, icon, null, 0.62, 1);
            await shot('04-compact-volume', 60);
        });

        // Notification banner.
        await step('notification', async () => {
            await wait(1800);
            const notify = (app, iconName, title, body) => {
                try {
                    const source = new MessageTray.Source({title: app, iconName});
                    Main.messageTray.add(source);
                    source.addNotification(new MessageTray.Notification({source, title, body}));
                } catch (e) {
                    note(`app notification: ${e.message}`);
                    Main.notify(title, body);
                }
            };
            notify('Fractal', 'chat-message-new-symbolic', 'Alice Martin', 'On se retrouve à 18 h devant la gare ?');
            await shot('05-banner-notification', 110);
            controller._dismissBanner();
            notify('Calendrier', 'x-office-calendar-symbolic', 'Réunion de projet', 'Dans 15 minutes · Salle B204');
            await wait(300);
            controller._dismissBanner();
            notify('Fichiers', 'folder-download-symbolic', 'Téléchargement terminé', 'rapport-final.pdf');
            await wait(300);
            controller._dismissBanner();
        });

        // Timer.
        await step('timer', async () => {
            await wait(600);
            controller.timer.start(25 * 60);
            await shot('06-compact-timer', 60);
        });

        // Notes content.
        await step('notes-data', () => {
            const sketch = controller.notes.create('sketch');
            sketch.strokes = [
                {tool: 'pen', color: [53, 132, 228], width: 4 / 400, points: [[0.1, 0.12, 1], [0.15, 0.2, 0.9], [0.22, 0.25, 0.8], [0.3, 0.22, 1], [0.38, 0.15, 1.1]]},
                {tool: 'rect', color: [230, 45, 66], width: 3 / 400, points: [[0.45, 0.06], [0.7, 0.26]]},
                {tool: 'arrow', color: [20, 20, 22], width: 3 / 400, points: [[0.75, 0.3], [0.9, 0.1]]},
                {tool: 'highlighter', color: [245, 194, 17], width: 4 / 400, points: [[0.1, 0.33, 1], [0.6, 0.33, 1]]},
            ];
            const text = controller.notes.create('text');
            text.text = 'Courses du week-end\n☑ Pain\n☐ Tomates\n☐ Café\n• Penser au cadeau de Léa';
            controller.notes.changed(text, true);
        });

        // Claude conversation with a pending permission.
        await step('claude-data', () => {
            const claude = controller.claude;
            claude.account = 'ready';
            claude.exchanges = [{
                id: 'x1', question: 'Ajoute une section Installation au README', label: null, running: true,
                thinking: false, failed: null, sources: [], blocks: [
                    {id: 's1', step: {tool: 'Read', ...describeTool('Read', {file_path: '/home/me/Projet/README.md'}, '/home/me/Projet'), state: 'done'}},
                    {id: 's0', step: {tool: 'WebSearch', ...describeTool('WebSearch', {query: 'gnome-extensions install'}, ''), state: 'done'}},
                    {id: 't1', text: 'Le README n’a pas encore de section **Installation**. Je l’ajoute après l’introduction, avec la commande `gnome-extensions install`.'},
                    {id: 's2', step: {tool: 'Edit', ...describeTool('Edit', {file_path: '/home/me/Projet/README.md'}, '/home/me/Projet'), state: 'running'}},
                ],
            }];
            claude.permission = {id: 'p', tool: 'Edit', input: {}, title: _('Edit %s?').format('README.md'), detail: '~/Projet/README.md',
                preview: '## Installation\n\ngnome-extensions install islet.zip'};
            claude.emit('account');
            claude.emit('changed');
            controller.panel.tab('claude')._syncPermission();
        });

        // Every tab, dark then light.
        for (const theme of ['dark', 'light']) {
            controller._settings.set_string('theme', theme);
            for (const tab of ['home', 'notifications', 'notes', 'controls', 'claude', 'timer', 'capture']) {
                await step(`tab ${tab}`, async () => {
                    if (tab === 'notes')
                        controller.panel.tab('notes')._select(controller.notes.notes[tab === 'notes' && theme === 'light' ? 1 : 0]);
                    controller.open(tab);
                    await shot(`10-${theme}-${tab}`, ['notes', 'claude'].includes(tab) ? 430 : 340);
                });
                if (theme === 'dark' && tab === 'notes') {
                    await step('sketch', async () => {
                        controller.panel.tab('notes')._select(controller.notes.notes.find(n => n.kind === 'sketch'));
                        await shot(`10-${theme}-sketch`, 430);
                    });
                }
                if (theme === 'light' && tab === 'claude')
                    break;
            }
            controller.island.close();
            await wait(600);
        }
        controller._settings.reset('theme');

        // Claude asks while the island is closed.
        await step('permission banner', async () => {
            controller.island.close();
            await wait(500);
            controller._permissionBanner();
            await shot('20-banner-permission', 110);
            controller.claude.permission = null;
            controller._permissionBanner();
        });

        await step('bluetooth', async () => {
            await wait(500);
            controller._bluetoothBanner({name: 'WH-1000XM5', icon: 'audio-headphones-symbolic', battery: 80});
            await shot('21-banner-bluetooth', 110);
            controller._dismissBanner();
        });

        await step('screenshot', async () => {
            await wait(500);
            controller._screenshotBanner(cover);
            await shot('22-banner-screenshot', 110);
            controller._dismissBanner();
        });

        await step('timer done', async () => {
            controller.timer.cancel();
            await wait(500);
            controller._timerFinished();
            await shot('23-banner-timer', 110);
            controller._dismissBanner();
        });

        await step('battery', async () => {
            controller.battery.percentage = 64;
            controller._batteryTransient();
            await shot('24-compact-battery', 60);
        });

        // Large island, compact island.
        for (const size of ['large', 'compact']) {
            await step(`size ${size}`, async () => {
                controller._settings.set_string('island-size', size);
                controller.open('home');
                await shot(`30-size-${size}`, 380);
                controller.island.close();
                await wait(400);
            });
        }
        controller._settings.reset('island-size');

        // The preferences window (GTK, libadwaita), in this session.
        await step('prefs', async () => {
            const repo = GLib.getenv('ISLET_REPO');
            const resource = GLib.getenv('ISLET_PREFS_RESOURCE');
            if (!repo || !resource) {
                note('prefs: skipped (no extensions app resource)');
                return;
            }
            const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE});
            launcher.setenv('WAYLAND_DISPLAY', global.context?.get_wayland_compositor?.()?.get_display_name?.() ?? 'wayland-0', true);
            launcher.setenv('GDK_BACKEND', 'wayland', true);
            // The container's accessibility bus answers slowly: GTK would wait on it.
            launcher.setenv('GTK_A11Y', 'none', true);
            launcher.setenv('NO_AT_BRIDGE', '1', true);
            launcher.setenv('GSK_RENDERER', 'cairo', true);
            launcher.setenv('GDK_DISABLE', 'gl,vulkan', true);
            const libdir = GLib.getenv('ISLET_SHELL_LIBDIR');
            if (libdir) {
                launcher.setenv('GI_TYPELIB_PATH', libdir, true);
                launcher.setenv('LD_LIBRARY_PATH', `${libdir}:${GLib.path_get_dirname(libdir)}`, true);
            }
            const proc = launcher.spawnv(['gjs', '-m', `${repo}/tests/prefs-run.js`, controller._extension.path, dir, resource]);
            const kill = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 45, () => {
                note('prefs: still running after 45 s, stopped');
                proc.force_exit();
                return GLib.SOURCE_REMOVE;
            });
            const [, output] = await new Promise(resolve => proc.communicate_utf8_async(null, null, (p, res) => resolve(p.communicate_utf8_finish(res))));
            GLib.source_remove(kill);
            for (const line of (output ?? '').trim().split('\n'))
                note(`prefs: ${line}`);
            const ok = proc.get_if_exited() && proc.get_exit_status() === 0;
            if (!ok)
                note('FAILED prefs');
        });

        // Disable and enable again: nothing must leak or break the clock.
        await step('re-enable', async () => {
            const extension = controller._extension;
            controller.destroy();
            const clock = Main.panel.statusArea.dateMenu._clockDisplay;
            note(`after disable: clock opacity ${clock.opacity}, osd show patched: ${String(Main.osdWindowManager.show).includes('depth')}`);
            await shot('40-after-disable', 60);
            const again = new Controller(extension);
            extension._controller = again;
            await wait(800);
            note(`re-enabled: island state ${again.island.state}`);
        });
    } catch (e) {
        note(`FAILED: ${e.message}\n${e.stack}`);
    }

    GLib.file_set_contents(`${dir}/selftest.log`, `${log.join('\n')}\n`);
    GLib.file_set_contents(`${dir}/done`, 'ok');
    await wait(500);
    global.context?.terminate?.();
}
