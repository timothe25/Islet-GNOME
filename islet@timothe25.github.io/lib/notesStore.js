// SPDX-License-Identifier: MIT
// Notes and sketches, saved in ~/.local/share/islet/notes.json (readable by the
// user only), a moment after the last change.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

const SAVE_DELAY_MS = 600;

/**
 * A note: {id, kind: 'text'|'sketch', text, strokes, modified}
 * A stroke: {tool: 'pen'|'highlighter'|'line'|'arrow'|'rect'|'ellipse',
 *            color: [r, g, b], width, points: [[x, y, pressure], …]}
 */
export class NotesStore extends EventEmitter {
    constructor(path = null) {
        super();
        const dir = path ? GLib.path_get_dirname(path) : GLib.build_filenamev([GLib.get_user_data_dir(), 'islet']);
        this._file = Gio.File.new_for_path(path ?? GLib.build_filenamev([dir, 'notes.json']));
        this._dir = dir;
        this._saveId = 0;
        this.notes = [];
        this._load();
    }

    _load() {
        try {
            const [ok, contents] = this._file.load_contents(null);
            if (!ok)
                return;
            const data = JSON.parse(new TextDecoder().decode(contents));
            if (Array.isArray(data?.notes))
                this.notes = data.notes.filter(n => n && typeof n.id === 'string');
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                console.warn(`Islet: notes could not be read: ${e.message}`);
        }
    }

    get(id) {
        return this.notes.find(n => n.id === id) ?? null;
    }

    create(kind) {
        const note = {
            id: GLib.uuid_string_random(),
            kind,
            text: '',
            strokes: [],
            modified: Date.now(),
        };
        this.notes.unshift(note);
        this.changed(note, true);
        return note;
    }

    /** Call after editing a note in place. */
    changed(note, structural = false) {
        note.modified = Date.now();
        // Most recently edited first.
        const index = this.notes.indexOf(note);
        if (index > 0) {
            this.notes.splice(index, 1);
            this.notes.unshift(note);
            structural = true;
        }
        this._scheduleSave();
        this.emit(structural ? 'list-changed' : 'note-changed', note);
    }

    remove(note) {
        const index = this.notes.indexOf(note);
        if (index < 0)
            return -1;
        this.notes.splice(index, 1);
        this._scheduleSave();
        this.emit('list-changed');
        return index;
    }

    restore(note, index) {
        this.notes.splice(Math.min(index, this.notes.length), 0, note);
        this._scheduleSave();
        this.emit('list-changed');
    }

    /** Empty text notes aren't worth keeping once left. */
    pruneEmpty(except = null) {
        const before = this.notes.length;
        this.notes = this.notes.filter(n => n === except ||
            (n.kind === 'text' ? n.text.trim().length > 0 : n.strokes.length > 0));
        if (this.notes.length !== before) {
            this._scheduleSave();
            this.emit('list-changed');
        }
    }

    _scheduleSave() {
        if (this._saveId)
            GLib.source_remove(this._saveId);
        this._saveId = GLib.timeout_add(GLib.PRIORITY_LOW, SAVE_DELAY_MS, () => {
            this._saveId = 0;
            this.save(true);
            return GLib.SOURCE_REMOVE;
        });
    }

    /**
     * Writes the notes to a temporary file, then renames it: a crash never
     * leaves half a file.
     *
     * @param {boolean} async - off the main loop (false only when the extension stops)
     */
    save(async = false) {
        try {
            GLib.mkdir_with_parents(this._dir, 0o700);
            const bytes = new TextEncoder().encode(JSON.stringify({version: 1, notes: this.notes}));
            const flags = Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION;
            if (!async) {
                this._file.replace_contents(bytes, null, false, flags, null);
                return;
            }
            this._file.replace_contents_bytes_async(new GLib.Bytes(bytes), null, false, flags, null, (file, res) => {
                try {
                    file.replace_contents_finish(res);
                } catch (e) {
                    console.warn(`Islet: notes could not be saved: ${e.message}`);
                }
            });
        } catch (e) {
            console.warn(`Islet: notes could not be saved: ${e.message}`);
        }
    }

    destroy() {
        if (this._saveId) {
            GLib.source_remove(this._saveId);
            this._saveId = 0;
            this.save();
        }
    }
}

/** Title of a note: its first line. */
export function noteTitle(note) {
    if (note.kind === 'sketch')
        return null;
    return note.text.split('\n').find(l => l.trim())?.replace(/^[-•☐☑]\s*/, '').trim() ?? '';
}
