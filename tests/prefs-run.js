// Opens Islet's preferences window the way the Extensions app does, saves a PNG
// of every page, and quits. Run inside a GNOME session (by the self-test):
//   gjs -m tests/prefs-run.js <extension-dir> <output-dir> <extensions-app.gresource>
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Adw from 'gi://Adw?version=1';
import {programArgs, exit} from 'system';

const [extDir, outDir, resource] = programArgs;
Gio.Resource.load(resource)._register();
printerr('step: resource registered');

const {ExtensionPreferences} = await import('resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js');
printerr('step: base class imported');
const {default: Prefs} = await import(`file://${extDir}/prefs.js`);
printerr('step: prefs imported');

const [, bytes] = GLib.file_get_contents(`${extDir}/metadata.json`);
const metadata = JSON.parse(new TextDecoder().decode(bytes));
metadata.path = extDir;
metadata.dir = Gio.File.new_for_path(extDir);
const prefs = new Prefs(metadata);
// The Extensions app keeps a registry of loaded extensions; this test has one.
ExtensionPreferences.lookupByUUID = () => prefs;

const wait = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => r() ?? GLib.SOURCE_REMOVE));

function save(widget, path) {
    const paintable = Gtk.WidgetPaintable.new(widget);
    const [w, h] = [widget.get_width(), widget.get_height()];
    const snapshot = Gtk.Snapshot.new();
    paintable.snapshot(snapshot, w, h);
    const node = snapshot.to_node();
    const texture = widget.get_native().get_renderer().render_texture(node, null);
    texture.save_to_png(path);
}

const app = new Adw.Application({application_id: 'io.github.timothe25.IsletPrefsTest'});
let status = 0;
app.connect('activate', async () => {
    printerr('step: activated');
    try {
        const window = new Adw.PreferencesWindow({application: app});
        printerr('step: window created');
        const getSettings = prefs.getSettings.bind(prefs);
        prefs.getSettings = (...args) => {
            printerr('step: getSettings');
            const settings = getSettings(...args);
            printerr('step: settings ready');
            return settings;
        };
        const add = window.add.bind(window);
        window.add = page => {
            printerr(`step: page ${page.title}`);
            add(page);
        };
        await prefs.fillPreferencesWindow(window);
        printerr('step: window filled');
        window.present();
        await wait(1500);
        const page = window.visible_page;
        const pages = [];
        for (let child = page?.get_parent()?.get_first_child(); child; child = child.get_next_sibling()) {
            if (child instanceof Adw.PreferencesPage)
                pages.push(child);
        }
        if (!pages.length)
            pages.push(page);
        for (const [i, p] of pages.entries()) {
            window.visible_page = p;
            await wait(500);
            save(window, `${outDir}/prefs-${i + 1}-${p.name || p.title}.png`.replace(/\s+/g, '_'));
            printerr(`prefs page ${i + 1}: ${p.title}`);
        }
    } catch (e) {
        printerr(`prefs FAILED: ${e.message}\n${e.stack}`);
        status = 1;
    }
    app.quit();
});
printerr('step: running');
// A main loop started from a module's top-level await must be runAsync():
// with run(), promise continuations inside it would never resume.
if (app.runAsync)
    await app.runAsync([]);
else
    app.run([]);
exit(status);
