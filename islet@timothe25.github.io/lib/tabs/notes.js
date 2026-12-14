// SPDX-License-Identifier: MIT
// Notes: quick text notes (title, bullets, checkboxes) and sketches.

import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {noteTitle} from '../notesStore.js';
import {flashCopied, icon, iconButton, label, relativeTime, textButton, vertical} from '../widgets.js';

const COLORS = [
    [20, 20, 22], [230, 45, 66], [237, 91, 0], [245, 194, 17], [58, 148, 74], [53, 132, 228], [145, 65, 172],
];
const WIDTHS = [2, 4, 8];
const TOOLS = [
    ['pen', 'islet:pen', () => _('Pen')],
    ['highlighter', 'islet:highlighter', () => _('Highlighter')],
    ['line', 'islet:line', () => _('Line')],
    ['arrow', 'islet:arrow', () => _('Arrow')],
    ['rect', 'islet:rect', () => _('Rectangle')],
    ['ellipse', 'islet:ellipse', () => _('Ellipse')],
    ['eraser', 'islet:eraser', () => _('Eraser')],
];

const UNCHECKED = '☐';
const CHECKED = '☑';
const BULLET = '•';

// MARK: Drawing

function strokePath(cr, stroke, w) {
    const pts = stroke.points.map(([x, y, p]) => [x * w, y * w, p ?? 1]);
    if (!pts.length)
        return;
    const [x0, y0] = pts[0];
    const [x1, y1] = pts[pts.length - 1];
    switch (stroke.tool) {
    case 'line':
    case 'arrow':
        cr.moveTo(x0, y0);
        cr.lineTo(x1, y1);
        if (stroke.tool === 'arrow' && Math.hypot(x1 - x0, y1 - y0) > 4) {
            const angle = Math.atan2(y1 - y0, x1 - x0);
            const head = Math.max(10, stroke.width * w * 3.5);
            for (const side of [-1, 1]) {
                cr.moveTo(x1, y1);
                cr.lineTo(x1 - head * Math.cos(angle + side * 0.45), y1 - head * Math.sin(angle + side * 0.45));
            }
        }
        break;
    case 'rect':
        cr.rectangle(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
        break;
    case 'ellipse': {
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        const rx = Math.max(1, Math.abs(x1 - x0) / 2), ry = Math.max(1, Math.abs(y1 - y0) / 2);
        cr.save();
        cr.translate(cx, cy);
        cr.scale(rx, ry);
        cr.arc(0, 0, 1, 0, 2 * Math.PI);
        cr.restore();
        break;
    }
    default:
        cr.moveTo(x0, y0);
        if (pts.length === 1) {
            cr.lineTo(x0 + 0.01, y0);
            break;
        }
        // Smooth curve through the midpoints.
        for (let i = 1; i < pts.length - 1; i++) {
            const [mx, my] = [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2];
            cr.curveTo(pts[i][0], pts[i][1], pts[i][0], pts[i][1], mx, my);
        }
        cr.lineTo(x1, y1);
    }
}

/** Draws strokes; the pen's width follows each point's speed. */
export function drawStrokes(cr, strokes, w, background = null) {
    if (background) {
        cr.setSourceRGBA(...background);
        cr.paint();
    }
    cr.setLineJoin(Cairo.LineJoin.ROUND);
    for (const stroke of strokes) {
        const [r, g, b] = stroke.color.map(c => c / 255);
        const width = stroke.width * w;
        if (stroke.tool === 'highlighter') {
            cr.setSourceRGBA(r, g, b, 0.35);
            cr.setLineCap(Cairo.LineCap.SQUARE);
            cr.setLineWidth(width * 3.5);
            strokePath(cr, stroke, w);
            cr.stroke();
            continue;
        }
        cr.setSourceRGBA(r, g, b, 1);
        cr.setLineCap(Cairo.LineCap.ROUND);
        if (stroke.tool === 'pen' && stroke.points.length > 2) {
            // Segment by segment, so the width can vary.
            const pts = stroke.points;
            for (let i = 1; i < pts.length; i++) {
                const p = ((pts[i - 1][2] ?? 1) + (pts[i][2] ?? 1)) / 2;
                cr.setLineWidth(Math.max(0.6, width * p));
                cr.moveTo(pts[i - 1][0] * w, pts[i - 1][1] * w);
                cr.lineTo(pts[i][0] * w, pts[i][1] * w);
                cr.stroke();
            }
            continue;
        }
        cr.setLineWidth(width);
        strokePath(cr, stroke, w);
        cr.stroke();
    }
}

const Canvas = GObject.registerClass({
    Signals: {'changed': {}},
}, class IsletSketchCanvas extends St.DrawingArea {
    _init() {
        super._init({style_class: 'islet-canvas', reactive: true, x_expand: true, y_expand: true});
        this.note = null;
        this.tool = 'pen';
        this.color = COLORS[0];
        // Not `width`: that is the actor's own width.
        this.penWidth = WIDTHS[1];
        this._current = null;
        this._redo = [];
        this._lastTime = 0;
    }

    setNote(note) {
        this.note = note;
        this._redo = [];
        this.queue_repaint();
    }

    get _w() {
        return Math.max(1, this.get_surface_size()[0]);
    }

    _point(event) {
        const [sx, sy] = event.get_coords();
        const [ok, x, y] = this.transform_stage_point(sx, sy);
        if (!ok)
            return null;
        return [x / this.width_px, y / this.width_px];
    }

    get width_px() {
        return Math.max(1, this.allocation.get_width());
    }

    vfunc_button_press_event(event) {
        if (!this.note || event.get_button() !== 1)
            return Clutter.EVENT_PROPAGATE;
        const p = this._point(event);
        if (!p)
            return Clutter.EVENT_PROPAGATE;
        this._lastTime = event.get_time();
        this._lastPoint = p;
        if (this.tool === 'eraser') {
            this._erasing = true;
            this._erase(p);
            return Clutter.EVENT_STOP;
        }
        // Widths are relative to the canvas width, so a sketch scales with the island.
        this._current = {tool: this.tool, color: this.color, width: this.penWidth / 400, points: [[...p, 1]]};
        this.note.strokes.push(this._current);
        this._redo = [];
        this._grab = global.stage.grab(this);
        this.queue_repaint();
        return Clutter.EVENT_STOP;
    }

    vfunc_motion_event(event) {
        const p = this._point(event);
        if (!p)
            return Clutter.EVENT_PROPAGATE;
        if (this._erasing) {
            this._erase(p);
            return Clutter.EVENT_STOP;
        }
        if (!this._current)
            return Clutter.EVENT_PROPAGATE;
        const shift = (event.get_state() & Clutter.ModifierType.SHIFT_MASK) !== 0;
        if (['line', 'arrow', 'rect', 'ellipse'].includes(this._current.tool)) {
            let [x, y] = p;
            const [x0, y0] = this._current.points[0];
            if (shift) {
                if (this._current.tool === 'rect' || this._current.tool === 'ellipse') {
                    // Square, circle.
                    const d = Math.max(Math.abs(x - x0), Math.abs(y - y0));
                    x = x0 + Math.sign(x - x0 || 1) * d;
                    y = y0 + Math.sign(y - y0 || 1) * d;
                } else {
                    // Snap to 45°.
                    const angle = Math.round(Math.atan2(y - y0, x - x0) / (Math.PI / 4)) * (Math.PI / 4);
                    const len = Math.hypot(x - x0, y - y0);
                    x = x0 + Math.cos(angle) * len;
                    y = y0 + Math.sin(angle) * len;
                }
            }
            this._current.points = [this._current.points[0], [x, y, 1]];
        } else {
            const dt = Math.max(1, event.get_time() - this._lastTime);
            const [lx, ly] = this._lastPoint;
            const speed = Math.hypot(p[0] - lx, p[1] - ly) * this.width_px / dt; // px per ms
            // Faster strokes are thinner, like ink.
            const pressure = Math.max(0.45, Math.min(1.25, 1.3 - speed * 0.35));
            const last = this._current.points[this._current.points.length - 1];
            const smoothed = last ? last[2] * 0.6 + pressure * 0.4 : pressure;
            if (Math.hypot(p[0] - lx, p[1] - ly) * this.width_px < 1.5)
                return Clutter.EVENT_STOP;
            this._current.points.push([p[0], p[1], Number(smoothed.toFixed(2))]);
            this._lastTime = event.get_time();
            this._lastPoint = p;
        }
        this.queue_repaint();
        return Clutter.EVENT_STOP;
    }

    vfunc_button_release_event() {
        if (this._erasing) {
            this._erasing = false;
            return Clutter.EVENT_STOP;
        }
        if (!this._current)
            return Clutter.EVENT_PROPAGATE;
        // Round the stroke's coordinates: smaller file, same drawing.
        this._current.points = this._current.points.map(([x, y, p]) => [Number(x.toFixed(4)), Number(y.toFixed(4)), p]);
        this._current = null;
        this._grab?.dismiss();
        this._grab = null;
        this.emit('changed');
        return Clutter.EVENT_STOP;
    }

    _erase([x, y]) {
        const radius = 10 / this.width_px;
        const before = this.note.strokes.length;
        this.note.strokes = this.note.strokes.filter(stroke => {
            const pts = stroke.points;
            if (['rect', 'ellipse', 'line', 'arrow'].includes(stroke.tool) && pts.length === 2) {
                // Hit test along the shape's outline.
                const [a, b] = pts;
                const samples = [];
                for (let t = 0; t <= 1; t += 0.05) {
                    if (stroke.tool === 'rect') {
                        samples.push([a[0] + (b[0] - a[0]) * t, a[1]], [a[0] + (b[0] - a[0]) * t, b[1]],
                            [a[0], a[1] + (b[1] - a[1]) * t], [b[0], a[1] + (b[1] - a[1]) * t]);
                    } else if (stroke.tool === 'ellipse') {
                        const angle = t * 2 * Math.PI;
                        samples.push([(a[0] + b[0]) / 2 + Math.cos(angle) * Math.abs(b[0] - a[0]) / 2,
                            (a[1] + b[1]) / 2 + Math.sin(angle) * Math.abs(b[1] - a[1]) / 2]);
                    } else {
                        samples.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
                    }
                }
                return !samples.some(([sx, sy]) => Math.hypot(sx - x, sy - y) < radius);
            }
            return !pts.some(([px, py]) => Math.hypot(px - x, py - y) < radius + stroke.width);
        });
        if (this.note.strokes.length !== before) {
            this._redo = [];
            this.queue_repaint();
            this.emit('changed');
        }
    }

    undo() {
        const stroke = this.note?.strokes.pop();
        if (!stroke)
            return;
        this._redo.push(stroke);
        this.queue_repaint();
        this.emit('changed');
    }

    redo() {
        const stroke = this._redo.pop();
        if (!stroke || !this.note)
            return;
        this.note.strokes.push(stroke);
        this.queue_repaint();
        this.emit('changed');
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [w] = this.get_surface_size();
        if (this.note)
            drawStrokes(cr, this.note.strokes, w);
        cr.$dispose();
    }
});

// MARK: Text

/** The text editor: a title line, then the body with bullets and checkboxes. */
class TextEditor {
    constructor() {
        this.title = new St.Entry({style_class: 'islet-note-title', can_focus: true, x_expand: true,
            hint_text: _('Title')});
        this.entry = new St.Entry({style_class: 'islet-note-entry', can_focus: true, x_expand: true,
            hint_text: _('Write here… “- ” starts a list, “[] ” a checklist.')});
        const text = this.entry.clutter_text;
        text.single_line_mode = false;
        text.activatable = false;
        text.line_wrap = true;
        text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        this.scroll = new St.ScrollView({style_class: 'islet-scroll islet-note-scroll', x_expand: true, y_expand: true,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: true});
        const box = new St.BoxLayout({...vertical(), x_expand: true, y_expand: true, reactive: true, style_class: 'islet-note-paper'});
        box.add_child(this.title);
        box.add_child(this.entry);
        // A click under the text puts the cursor at its end.
        box.connect('button-press-event', () => {
            this.focusBody();
            return Clutter.EVENT_STOP;
        });
        if (this.scroll.set_child)
            this.scroll.set_child(box);
        else
            this.scroll.add_actor(box);
        this._note = null;
        this._busy = false;

        this.title.clutter_text.connect('text-changed', () => this._onChanged());
        // Enter in the title goes to the body.
        this.title.clutter_text.connect('activate', () => this.focusBody(0));
        text.connect('text-changed', () => this._onChanged());
        text.connect('key-press-event', (_a, event) => this._onKey(event));
        text.connect('button-press-event', (_a, event) => this._onClick(event));
    }

    setNote(note) {
        this._note = note;
        this._busy = true;
        const [first = '', ...rest] = (note?.text ?? '').split('\n');
        this.title.text = first;
        this.entry.text = rest.join('\n');
        this._busy = false;
    }

    /** A new note starts on its title; an existing one at the end of its body. */
    focus() {
        if (!this.title.text) {
            this.title.grab_key_focus();
            return;
        }
        this.focusBody();
    }

    focusBody(position = -1) {
        this.entry.grab_key_focus();
        const text = this.entry.clutter_text;
        text.set_cursor_position(position);
        text.set_selection_bound(position);
    }

    _onChanged() {
        if (this._busy || !this._note)
            return;
        const text = this.entry.clutter_text;
        let value = text.text;
        // "[] " → ☐ and "- " → • at the start of a line.
        const replaced = value.replace(/^(\s*)\[\s?\] /gm, `$1${UNCHECKED} `).replace(/^(\s*)[-*] /gm, `$1${BULLET} `);
        if (replaced !== value) {
            const cursor = text.get_cursor_position();
            const delta = replaced.length - value.length;
            this._busy = true;
            text.text = replaced;
            text.set_cursor_position(cursor < 0 ? -1 : cursor + delta);
            this._busy = false;
            value = replaced;
        }
        const title = this.title.text.replace(/\n/g, ' ');
        this._note.text = value ? `${title}\n${value}` : title;
        this.onChanged?.();
    }

    _lineAt(position) {
        const value = this.entry.clutter_text.text;
        const chars = [...value];
        const pos = position < 0 ? chars.length : position;
        let start = pos;
        while (start > 0 && chars[start - 1] !== '\n')
            start--;
        let end = pos;
        while (end < chars.length && chars[end] !== '\n')
            end++;
        return {start, end, line: chars.slice(start, end).join(''), chars};
    }

    _onKey(event) {
        const key = event.get_key_symbol();
        const text = this.entry.clutter_text;
        // Backspace at the very start goes back to the title.
        if (key === Clutter.KEY_BackSpace && text.get_cursor_position() === 0 && text.get_selection_bound() <= 0) {
            this.title.grab_key_focus();
            this.title.clutter_text.set_cursor_position(-1);
            return Clutter.EVENT_STOP;
        }
        if (key !== Clutter.KEY_Return && key !== Clutter.KEY_KP_Enter)
            return Clutter.EVENT_PROPAGATE;
        const {start, line} = this._lineAt(text.get_cursor_position());
        const match = line.match(new RegExp(`^(\\s*)(${BULLET}|${UNCHECKED}|${CHECKED}) `));
        if (!match)
            return Clutter.EVENT_PROPAGATE;
        if (line.trim() === match[2]) {
            // Enter on an empty item ends the list.
            text.delete_text(start, start + [...line].length);
            return Clutter.EVENT_STOP;
        }
        const marker = match[2] === BULLET ? BULLET : UNCHECKED;
        text.insert_text(`\n${match[1]}${marker} `, text.get_cursor_position());
        return Clutter.EVENT_STOP;
    }

    /** Clicking a checkbox ticks it. */
    _onClick(event) {
        const text = this.entry.clutter_text;
        const [sx, sy] = event.get_coords();
        const [ok, x, y] = text.transform_stage_point(sx, sy);
        if (!ok)
            return Clutter.EVENT_PROPAGATE;
        const position = text.coords_to_position(x, y);
        const {start, line} = this._lineAt(position);
        const match = line.match(new RegExp(`^(\\s*)(${UNCHECKED}|${CHECKED})`));
        if (!match)
            return Clutter.EVENT_PROPAGATE;
        const boxIndex = start + [...match[1]].length;
        if (Math.abs(position - boxIndex) > 1)
            return Clutter.EVENT_PROPAGATE;
        const toggled = match[2] === UNCHECKED ? CHECKED : UNCHECKED;
        text.delete_text(boxIndex, boxIndex + 1);
        text.insert_text(toggled, boxIndex);
        return Clutter.EVENT_STOP;
    }
}

// MARK: Tab

export class NotesTab {
    constructor({store}) {
        this.id = 'notes';
        this.title = _('Notes');
        this.icon = 'islet:note';
        this._store = store;
        this._note = null;
        this._undo = null;

        this.actor = new St.BoxLayout({style_class: 'islet-notes', x_expand: true, y_expand: true});

        // Sidebar.
        const sidebar = new St.BoxLayout({...vertical(), style_class: 'islet-notes-sidebar'});
        const create = new St.BoxLayout({style_class: 'islet-notes-create'});
        const newNote = textButton(_('Note'), () => this.newNote('text'), 'islet-chip', 'list-add-symbolic');
        const newSketch = textButton(_('Sketch'), () => this.newNote('sketch'), 'islet-chip', 'islet:pen');
        newNote.x_expand = newSketch.x_expand = true;
        create.add_child(newNote);
        create.add_child(newSketch);
        sidebar.add_child(create);
        this._listScroll = new St.ScrollView({style_class: 'islet-scroll', x_expand: true, y_expand: true,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: true});
        this._list = new St.BoxLayout({...vertical(), style_class: 'islet-notes-list'});
        if (this._listScroll.set_child)
            this._listScroll.set_child(this._list);
        else
            this._listScroll.add_actor(this._list);
        sidebar.add_child(this._listScroll);
        this.actor.add_child(sidebar);

        // Editor.
        this._editorBox = new St.BoxLayout({...vertical(), x_expand: true, y_expand: true, style_class: 'islet-note-editor',
            clip_to_allocation: true});
        this._toolbar = new St.BoxLayout({style_class: 'islet-note-toolbar', x_expand: true});
        this._editorBox.add_child(this._toolbar);
        this._stack = new St.Widget({layout_manager: new Clutter.BinLayout(), x_expand: true, y_expand: true});
        this._text = new TextEditor();
        this._text.onChanged = () => this._store.changed(this._note);
        this._canvasFrame = new St.BoxLayout({style_class: 'islet-sketch', x_expand: true, y_expand: true});
        this._tools = new St.BoxLayout({...vertical(), style_class: 'islet-segment islet-tool-column', y_align: Clutter.ActorAlign.START});
        this._toolButtons = new Map();
        for (const [id, iconName, name] of TOOLS) {
            const b = iconButton(iconName, name(), () => {
                this._canvas.tool = id;
                this._syncTools();
            }, 'islet-tool', 14);
            this._toolButtons.set(id, b);
            this._tools.add_child(b);
        }
        this._canvasFrame.add_child(this._tools);
        const paper = new St.Bin({style_class: 'islet-canvas-frame', x_expand: true, y_expand: true, clip_to_allocation: true});
        this._canvas = new Canvas();
        this._canvas.connect('changed', () => this._store.changed(this._note));
        paper.set_child(this._canvas);
        this._canvasFrame.add_child(paper);
        this._empty = new St.BoxLayout({...vertical(), style_class: 'islet-empty', x_expand: true, y_expand: true,
            x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
        this._empty.add_child(icon('islet:note', 32, 'islet-empty-icon'));
        this._empty.add_child(label(_('No notes yet'), 'islet-empty-title'));
        this._stack.add_child(this._text.scroll);
        this._stack.add_child(this._canvasFrame);
        this._stack.add_child(this._empty);
        this._editorBox.add_child(this._stack);
        this.actor.add_child(this._editorBox);

        store.connectObject('list-changed', () => this._syncList(), 'note-changed', () => this._syncList(true), this);
        this._syncList();
        this._select(store.notes[0] ?? null);
    }

    newNote(kind) {
        this._store.pruneEmpty();
        const note = this._store.create(kind);
        this._select(note);
        if (kind === 'text')
            this._text.focus();
        return note;
    }

    _select(note) {
        if (this._note && this._note !== note)
            this._store.pruneEmpty(note);
        this._note = note;
        this._text.scroll.visible = note?.kind === 'text';
        this._canvasFrame.visible = note?.kind === 'sketch';
        this._empty.visible = !note;
        if (note?.kind === 'text')
            this._text.setNote(note);
        else if (note?.kind === 'sketch')
            this._canvas.setNote(note);
        this._buildToolbar();
        this._syncList();
    }

    _syncList(light = false) {
        if (light && this._listRows) {
            // Only titles changed.
            for (const [note, row] of this._listRows)
                row.title.text = this._rowTitle(note);
            return;
        }
        this._list.destroy_all_children();
        this._listRows = new Map();
        for (const note of this._store.notes) {
            const button = new St.Button({style_class: 'islet-note-row', x_expand: true, can_focus: true});
            const box = new St.BoxLayout({...vertical(), x_expand: true});
            const title = label(this._rowTitle(note), 'islet-note-row-title');
            box.add_child(title);
            box.add_child(label(relativeTime(GLib.DateTime.new_from_unix_local(Math.floor(note.modified / 1000)), _), 'islet-caption'));
            button.set_child(box);
            if (note === this._note)
                button.add_style_pseudo_class('checked');
            button.connect('clicked', () => this._select(note));
            this._list.add_child(button);
            this._listRows.set(note, {title});
        }
    }

    _rowTitle(note) {
        if (note.kind === 'sketch')
            return _('Sketch');
        return noteTitle(note) || _('New note');
    }

    _buildToolbar() {
        this._toolbar.destroy_all_children();
        const note = this._note;
        if (note?.kind === 'sketch') {
            const colors = new St.BoxLayout({style_class: 'islet-colors'});
            this._colorButtons = new Map();
            for (const rgb of COLORS) {
                const b = new St.Button({style_class: 'islet-color-dot', accessible_name: _('Colour')});
                b.set_style(`background-color: rgb(${rgb.join(',')});`);
                b.connect('clicked', () => {
                    this._canvas.color = rgb;
                    if (this._canvas.tool === 'eraser')
                        this._canvas.tool = 'pen';
                    this._syncTools();
                });
                this._colorButtons.set(rgb, b);
                colors.add_child(b);
            }
            this._toolbar.add_child(colors);
            const widths = new St.BoxLayout({style_class: 'islet-segment'});
            this._widthButtons = new Map();
            for (const w of WIDTHS) {
                const dot = new St.Widget({style_class: 'islet-width-dot', width: w + 3, height: w + 3,
                    x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
                const b = new St.Button({style_class: 'islet-tool', child: dot, accessible_name: _('Width')});
                b.connect('clicked', () => {
                    this._canvas.penWidth = w;
                    this._syncTools();
                });
                this._widthButtons.set(w, b);
                widths.add_child(b);
            }
            this._toolbar.add_child(widths);
            this._toolbar.add_child(new St.Widget({x_expand: true}));
            this._toolbar.add_child(iconButton('edit-undo-symbolic', _('Undo'), () => this._canvas.undo(), 'islet-tool', 14));
            this._toolbar.add_child(iconButton('edit-redo-symbolic', _('Redo'), () => this._canvas.redo(), 'islet-tool', 14));
            this._syncTools();
        } else {
            this._toolbar.add_child(new St.Widget({x_expand: true}));
        }
        if (note) {
            this._toolbar.add_child(iconButton('edit-copy-symbolic', _('Copy'), b => this._copy(b), 'islet-tool', 14));
            this._toolbar.add_child(iconButton('user-trash-symbolic', _('Delete'), () => this._delete(), 'islet-tool', 14));
        }
        if (this._undo) {
            const restore = textButton(_('Undo Delete'), () => {
                const {note: deleted, index} = this._undo;
                this._clearUndo();
                this._store.restore(deleted, index);
                this._select(deleted);
            }, 'islet-chip islet-undo-chip');
            this._toolbar.insert_child_at_index(restore, 0);
        }
    }

    _syncTools() {
        for (const [id, b] of this._toolButtons ?? []) {
            if (id === this._canvas.tool)
                b.add_style_pseudo_class('checked');
            else
                b.remove_style_pseudo_class('checked');
        }
        for (const [rgb, b] of this._colorButtons ?? []) {
            if (rgb === this._canvas.color)
                b.add_style_pseudo_class('checked');
            else
                b.remove_style_pseudo_class('checked');
        }
        for (const [w, b] of this._widthButtons ?? []) {
            if (w === this._canvas.penWidth)
                b.add_style_pseudo_class('checked');
            else
                b.remove_style_pseudo_class('checked');
        }
    }

    _copy(button = null) {
        const note = this._note;
        if (!note)
            return;
        const clipboard = St.Clipboard.get_default();
        if (note.kind === 'text') {
            clipboard.set_text(St.ClipboardType.CLIPBOARD, note.text);
            flashCopied(button);
            return;
        }
        // The sketch as a PNG on white: the whole drawing, whatever its extent.
        try {
            const width = 1600;
            // Coordinates are fractions of the canvas width (x and y alike).
            const canvas = this._canvas.allocation;
            const pageRatio = canvas.get_width() > 0 ? canvas.get_height() / canvas.get_width() : 0.5;
            let bottom = 0, right = 0;
            for (const stroke of note.strokes) {
                const reach = stroke.width * (stroke.tool === 'highlighter' ? 2 : 1) + 0.01;
                for (const [x, y] of stroke.points) {
                    bottom = Math.max(bottom, y + reach);
                    right = Math.max(right, x + reach);
                }
            }
            const scaleX = Math.max(1, right);
            const height = Math.round(width / scaleX * Math.max(pageRatio, bottom));
            const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, width, Math.max(1, height));
            const cr = new Cairo.Context(surface);
            cr.setSourceRGBA(1, 1, 1, 1);
            cr.paint();
            drawStrokes(cr, note.strokes, width / scaleX);
            cr.$dispose();
            const [path] = [GLib.build_filenamev([GLib.get_tmp_dir(), `islet-sketch-${GLib.get_monotonic_time()}.png`])];
            surface.writeToPNG(path);
            const [, bytes] = GLib.file_get_contents(path);
            GLib.unlink(path);
            clipboard.set_content(St.ClipboardType.CLIPBOARD, 'image/png', new GLib.Bytes(bytes));
            flashCopied(button);
            this.lastCopy = {width, height};
        } catch (e) {
            console.warn(`Islet: sketch copy failed: ${e.message}`);
        }
    }

    _delete() {
        const note = this._note;
        if (!note)
            return;
        const index = this._store.remove(note);
        this._clearUndo();
        this._undo = {note, index};
        this._undoId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 6, () => {
            this._undoId = 0;
            this._undo = null;
            this._buildToolbar();
            return GLib.SOURCE_REMOVE;
        });
        this._note = null;
        this._select(this._store.notes[Math.min(index, this._store.notes.length - 1)] ?? null);
    }

    _clearUndo() {
        if (this._undoId)
            GLib.source_remove(this._undoId);
        this._undoId = 0;
        this._undo = null;
    }

    onShow() {
        if (this._note?.kind === 'text')
            this._text.focus();
    }

    onIslandClosed() {
        this._store.pruneEmpty(this._note?.kind === 'text' && !this._note.text.trim() ? null : this._note);
        if (this._note && !this._store.notes.includes(this._note))
            this._select(this._store.notes[0] ?? null);
    }

    destroy() {
        this._clearUndo();
        this._store.disconnectObject(this);
    }
}
