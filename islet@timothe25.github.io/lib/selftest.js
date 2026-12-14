// SPDX-License-Identifier: MIT
// Development only, never loaded in normal use: when GNOME Shell starts with
// ISLET_SELFTEST=<folder>, every island state is shown in turn and saved as a PNG
// in that folder, then the shell quits. The CI runs this in a headless GNOME Shell.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import Cairo from 'cairo';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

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
    const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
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
        note(`shot ${name} (island ${controller.island.state} ${controller.island.width}x${controller.island.height})`);
    };

    const step = async (name, fn) => {
        try {
            await fn();
        } catch (e) {
            note(`FAILED ${name}: ${e.message}\n${e.stack}`);
        }
    };

    try {
        await wait(2500);
        Main.overview.hide();
        await wait(1200);
        note(`GNOME Shell ${Config.PACKAGE_VERSION}, scale ${scale}, monitor ${monitor.width}x${monitor.height}`);
        await shot('01-idle', 60);

        // Now playing.
        const player = new FakePlayer();
        const cover = makeCover(dir);
        await step('media', async () => {
            const media = controller.media;
            media.current = player;
            media._setArtwork(cover);
            media.emit('changed');
            await shot('02-compact-media', 60);
            media.emit('track-changed');
            await shot('03-banner-track', 110);
            controller._dismissBanner();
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
            Main.notify('Alice Martin', 'On se retrouve à 18 h devant la gare ?');
            await shot('05-banner-notification', 110);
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
                    {id: 's1', step: {tool: 'Read', icon: 'document-open-symbolic', title: 'Read README.md', detail: 'README.md', activity: 'Reading README.md', state: 'done'}},
                    {id: 't1', text: 'Le README n’a pas encore de section **Installation**. Je l’ajoute après l’introduction, avec la commande `gnome-extensions install`.'},
                    {id: 's2', step: {tool: 'Edit', icon: 'document-edit-symbolic', title: 'Edited README.md', detail: 'README.md', activity: 'Editing README.md', state: 'running'}},
                ],
            }];
            claude.permission = {id: 'p', tool: 'Edit', input: {}, title: 'Edit README.md?', detail: 'Projet/README.md',
                preview: '## Installation\n\ngnome-extensions install islet.zip'};
            claude.emit('account');
            claude.emit('changed');
        });

        // Every tab, dark then light.
        for (const theme of ['dark', 'light']) {
            controller._settings.set_string('theme', theme);
            for (const tab of ['home', 'notifications', 'notes', 'controls', 'claude', 'timer', 'capture']) {
                await step(`tab ${tab}`, async () => {
                    if (tab === 'notes')
                        controller.panel.tab('notes')._select(controller.notes.notes[tab === 'notes' && theme === 'light' ? 1 : 0]);
                    controller.open(tab);
                    await shot(`10-${theme}-${tab}`, 340);
                });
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
