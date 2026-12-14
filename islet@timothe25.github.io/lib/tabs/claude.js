// SPDX-License-Identifier: MIT
// Claude: ask, or have it do things (after approval in the island).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {Models} from '../claude.js';
import {copyText, icon, iconButton, label, markdownToMarkup, openUri, textButton, vertical} from '../widgets.js';

const INSTALL_COMMAND = 'curl -fsSL https://claude.ai/install.sh | bash';

/** Asks the desktop portal for a folder; resolves with its path or null. */
function chooseFolder(title) {
    return new Promise(resolve => {
        const bus = Gio.DBus.session;
        const token = `islet${GLib.random_int()}`;
        const sender = bus.get_unique_name().slice(1).replace(/\./g, '_');
        const requestPath = `/org/freedesktop/portal/desktop/request/${sender}/${token}`;
        let subscription = 0;
        subscription = bus.signal_subscribe('org.freedesktop.portal.Desktop', 'org.freedesktop.portal.Request',
            'Response', requestPath, null, Gio.DBusSignalFlags.NONE, (_c, _s, _p, _i, _sig, params) => {
                bus.signal_unsubscribe(subscription);
                const [response, results] = params.deepUnpack();
                const uris = results.uris?.deepUnpack() ?? [];
                if (response !== 0 || !uris.length) {
                    resolve(null);
                    return;
                }
                resolve(Gio.File.new_for_uri(uris[0]).get_path());
            });
        bus.call('org.freedesktop.portal.Desktop', '/org/freedesktop/portal/desktop',
            'org.freedesktop.portal.FileChooser', 'OpenFile',
            new GLib.Variant('(ssa{sv})', ['', title, {
                handle_token: new GLib.Variant('s', token),
                directory: new GLib.Variant('b', true),
                modal: new GLib.Variant('b', true),
            }]), null, Gio.DBusCallFlags.NONE, -1, null, (conn, res) => {
                try {
                    conn.call_finish(res);
                } catch (e) {
                    bus.signal_unsubscribe(subscription);
                    console.warn(`Islet: folder chooser unavailable: ${e.message}`);
                    resolve(null);
                }
            });
    });
}

export class ClaudeTab {
    constructor({claude, theme, reopen, settings}) {
        this._settings = settings;
        this.id = 'claude';
        this.title = _('Claude');
        this.icon = 'islet:claude';
        this._claude = claude;
        this._theme = theme;
        this._reopen = reopen;
        this._rows = new Map(); // exchange id -> {box, blocks: Map}

        this.actor = new St.BoxLayout({style_class: 'islet-claude', ...vertical(), x_expand: true, y_expand: true});

        // Header: working folder, new conversation.
        const header = new St.BoxLayout({style_class: 'islet-toolbar', x_expand: true});
        this._folder = textButton('', () => this._chooseFolder(), 'islet-chip', 'folder-symbolic');
        header.add_child(this._folder);
        header.add_child(new St.Widget({x_expand: true}));
        this._newButton = iconButton('islet:new-chat', _('New Conversation'), () => claude.clear(), 'islet-tool', 14);
        header.add_child(this._newButton);
        this.actor.add_child(header);

        // Conversation.
        this._scroll = new St.ScrollView({style_class: 'islet-scroll islet-chat-scroll', x_expand: true, y_expand: true,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: true});
        this._chat = new St.BoxLayout({...vertical(), style_class: 'islet-chat', x_expand: true});
        if (this._scroll.set_child)
            this._scroll.set_child(this._chat);
        else
            this._scroll.add_actor(this._chat);
        this.actor.add_child(this._scroll);

        // Welcome / account states.
        this._welcome = new St.BoxLayout({...vertical(), style_class: 'islet-empty', x_expand: true, y_expand: true,
            x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
        this.actor.add_child(this._welcome);

        // Permission card.
        this._permission = new St.BoxLayout({...vertical(), style_class: 'islet-permission', x_expand: true, visible: false});
        this.actor.add_child(this._permission);

        // Options: model, reasoning, actions, account.
        this._options = this._buildOptions();
        this.actor.add_child(this._options);

        // Input.
        const input = new St.BoxLayout({style_class: 'islet-chat-input', x_expand: true});
        this._optionsButton = textButton('', () => this._toggleOptions(), 'islet-chip islet-model-chip', 'islet:claude');
        this._optionsButton.accessible_name = _('Claude Options');
        input.add_child(this._optionsButton);
        this._entry = new St.Entry({style_class: 'islet-entry', hint_text: _('Ask Claude…'), x_expand: true, can_focus: true});
        this._entry.clutter_text.connect('activate', () => this._send());
        input.add_child(this._entry);
        this._sendButton = iconButton('go-up-symbolic', _('Send'), () => this._send(), 'islet-send', 16);
        input.add_child(this._sendButton);
        this._input = input;
        this.actor.add_child(input);

        settings.connectObject('changed', (_s, key) => {
            if (key.startsWith('claude-'))
                this._syncOptions();
        }, this);
        claude.connectObject('changed', () => this._sync(), 'account', () => {
            this._syncAccount();
            this._syncOptions();
        },
            'permission', () => this._syncPermission(), this);
        theme.connectObject('changed', () => this._restyle(), this);
        this._syncAccount();
        this._sync();
        this._restyle();
        this._syncOptions();
    }

    _buildOptions() {
        // Sits right above the input, even when there's no conversation yet.
        const box = new St.BoxLayout({...vertical(), style_class: 'islet-claude-options', x_expand: true, visible: false,
            y_align: Clutter.ActorAlign.END});
        const row = (title, key, choices) => {
            const line = new St.BoxLayout({style_class: 'islet-option-row', x_expand: true});
            line.add_child(label(title, 'islet-option-title', {y_align: Clutter.ActorAlign.CENTER}));
            const chips = new St.BoxLayout({style_class: 'islet-segment islet-option-chips', x_expand: true, x_align: Clutter.ActorAlign.END});
            for (const [id, name] of choices) {
                const chip = textButton(name, () => this._settings.set_string(key, id), 'islet-option');
                chip._option = [key, id];
                chips.add_child(chip);
            }
            line.add_child(chips);
            box.add_child(line);
            return chips;
        };
        this._chipRows = [
            row(_('Model'), 'claude-model', Models.map(([id, name]) => [id, name.replace(' 5.5', '')])),
            row(_('Reasoning'), 'claude-effort', [['low', _('Quick')], ['medium', _('Balanced')], ['high', _('Thorough')]]),
            row(_('Actions'), 'claude-autonomy', [['ask', _('Ask first')], ['accept-edits', _('Edit freely')]]),
        ];
        const account = new St.BoxLayout({style_class: 'islet-option-row islet-account-row', x_expand: true});
        this._accountText = label('', 'islet-secondary', {x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        account.add_child(this._accountText);
        this._accountButton = textButton('', () => {
            if (this._claude.account === 'ready')
                this._claude.signOut();
            else
                this._claude.signIn();
        }, 'islet-chip');
        account.add_child(this._accountButton);
        box.add_child(account);
        return box;
    }

    _toggleOptions(show = !this._options.visible) {
        const box = this._options;
        box.remove_all_transitions();
        if (show) {
            if (this._claude.account === 'unknown')
                this._claude.checkAccount();
            box.y_expand = !this._scroll.visible;
            box.visible = true;
            box.opacity = 0;
            box.translation_y = 10;
            box.ease({opacity: 255, translation_y: 0, duration: 260, mode: Clutter.AnimationMode.EASE_OUT_QUINT});
            this._optionsButton.add_style_pseudo_class('checked');
            // Room for the menu: the welcome text steps aside.
            this._welcome.visible = false;
        } else {
            box.ease({opacity: 0, translation_y: 6, duration: 160, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onStopped: () => {
                    box.visible = false;
                    box.translation_y = 0;
                    this._sync();
                }});
            this._optionsButton.remove_style_pseudo_class('checked');
        }
    }

    _syncOptions() {
        for (const chips of this._chipRows ?? []) {
            for (let chip = chips.get_first_child(); chip; chip = chip.get_next_sibling()) {
                const [key, id] = chip._option;
                if (this._settings.get_string(key) === id)
                    chip.add_style_pseudo_class('checked');
                else
                    chip.remove_style_pseudo_class('checked');
            }
        }
        const model = Models.find(([id]) => id === this._settings.get_string('claude-model'))?.[1] ?? 'Claude';
        this._optionsButton.child.get_last_child().text = model.replace(' 5.5', '');
        const state = this._claude.account;
        const ready = state === 'ready';
        this._accountText.text = ready
            ? (this._claude.email ? _('Signed in as %s').format(this._claude.email) : _('Signed in to Claude'))
            : state === 'checking' ? _('Checking…') : state === 'missing' ? _('Claude Code is not installed') : _('Not signed in');
        this._accountButton.child.get_last_child().text = ready ? _('Sign Out') : _('Sign In');
        this._accountButton.visible = state !== 'missing' && state !== 'checking' && state !== 'signing-in';
    }

    _restyle() {
        this._sendButton.set_style(`background-color: ${this._theme.accentCss};`);
        for (const {bubble} of this._rows.values())
            bubble?.set_style(`background-color: ${this._theme.accentCss};`);
    }

    async _chooseFolder() {
        this.onBeforePortal?.();
        const path = await chooseFolder(_('Claude’s working folder'));
        if (path)
            this._claude.folder = path;
        this._reopen?.();
    }

    _send() {
        const text = this._entry.text.trim();
        if (this._claude.busy) {
            this._claude.stop();
            return;
        }
        if (!text)
            return;
        this._entry.text = '';
        this._claude.ask(text);
    }

    _syncAccount() {
        const state = this._claude.account;
        this._welcome.destroy_all_children();
        const add = actor => this._welcome.add_child(actor);
        const hasConversation = this._claude.exchanges.length > 0;
        this._input.visible = state === 'ready' || state === 'unknown' || state === 'checking' || hasConversation;
        switch (state) {
        case 'missing': {
            add(icon('islet:claude', 32, 'islet-empty-icon'));
            add(label(_('Claude Code is not installed'), 'islet-empty-title'));
            add(label(_('Install it in a terminal, then come back:'), 'islet-secondary'));
            const command = textButton(INSTALL_COMMAND, b => copyText(INSTALL_COMMAND, b), 'islet-code-chip', 'edit-copy-symbolic');
            add(command);
            add(textButton(_('Check Again'), () => this._claude.checkAccount(), 'islet-chip'));
            break;
        }
        case 'signed-out':
            add(icon('islet:claude', 32, 'islet-empty-icon'));
            add(label(_('Sign in to Claude'), 'islet-empty-title'));
            add(label(_('Use your Claude account; no API key needed.'), 'islet-secondary'));
            add(textButton(_('Sign In'), () => this._claude.signIn(), 'islet-button islet-accent-button'));
            break;
        case 'signing-in':
            add(icon('islet:claude', 32, 'islet-empty-icon'));
            add(label(_('Finish signing in in your browser'), 'islet-empty-title'));
            add(textButton(_('Cancel'), () => this._claude.cancelSignIn(), 'islet-chip'));
            break;
        default:
            add(icon('islet:claude', 32, 'islet-empty-icon islet-claude-mark'));
            add(label(_('Ask, or have it done'), 'islet-empty-title'));
            add(label(_('Claude reads files, searches the web, and edits or runs\nonly after your approval here.'), 'islet-secondary islet-center'));
        }
        this._sync();
    }

    _sync() {
        const exchanges = this._claude.exchanges;
        this._welcome.visible = exchanges.length === 0 && !this._options?.visible;
        this._scroll.visible = exchanges.length > 0;
        this._folder.child.get_last_child().text = GLib.path_get_basename(this._claude.folder) || '/';
        this._newButton.visible = exchanges.length > 0;

        // Remove rows of exchanges that are gone.
        const ids = new Set(exchanges.map(e => e.id));
        for (const [id, row] of this._rows) {
            if (!ids.has(id)) {
                row.box.destroy();
                this._rows.delete(id);
            }
        }
        for (const exchange of exchanges)
            this._syncExchange(exchange);

        const busy = this._claude.busy;
        this._sendButton.child.icon_name = busy ? 'media-playback-stop-symbolic' : 'go-up-symbolic';
        this._sendButton.accessible_name = busy ? _('Stop') : _('Send');
        this._scrollToEnd();
    }

    _syncExchange(exchange) {
        let row = this._rows.get(exchange.id);
        if (!row) {
            const box = new St.BoxLayout({...vertical(), style_class: 'islet-exchange', x_expand: true});
            const question = new St.Label({text: exchange.label ?? exchange.question, style_class: 'islet-question',
                x_align: Clutter.ActorAlign.END});
            question.clutter_text.line_wrap = true;
            question.clutter_text.ellipsize = 0; // Pango.EllipsizeMode.NONE: wrap instead
            question.set_style(`background-color: ${this._theme.accentCss};`);
            box.add_child(question);
            const blocks = new St.BoxLayout({...vertical(), style_class: 'islet-answer', x_expand: true});
            box.add_child(blocks);
            const status = new St.Label({style_class: 'islet-secondary islet-status'});
            box.add_child(status);
            const footer = new St.BoxLayout({style_class: 'islet-answer-footer'});
            box.add_child(footer);
            this._chat.add_child(box);
            row = {box, bubble: question, blocks, status, footer, items: new Map()};
            this._rows.set(exchange.id, row);
        }
        for (const block of exchange.blocks) {
            let item = row.items.get(block.id);
            if (block.text !== undefined) {
                if (!item) {
                    item = new St.Label({style_class: 'islet-answer-text', x_expand: true});
                    item.clutter_text.line_wrap = true;
                    item.clutter_text.ellipsize = 0;
                    item.clutter_text.use_markup = true;
                    item._source = null;
                    row.blocks.add_child(item);
                    row.items.set(block.id, item);
                }
                if (item._source !== block.text) {
                    item._source = block.text;
                    try {
                        item.clutter_text.set_markup(markdownToMarkup(block.text));
                    } catch {
                        item.text = block.text;
                    }
                }
            } else if (block.step) {
                if (!item) {
                    item = new St.BoxLayout({style_class: 'islet-step', x_expand: true});
                    item._icon = icon(block.step.icon, 14);
                    item._title = label('', 'islet-step-title', {x_expand: true});
                    item._state = new St.Icon({icon_size: 12, style_class: 'islet-step-state'});
                    item.add_child(item._icon);
                    item.add_child(item._title);
                    item.add_child(item._state);
                    row.blocks.add_child(item);
                    row.items.set(block.id, item);
                }
                const step = block.step;
                item._icon.gicon = Gio.ThemedIcon.new(step.icon);
                item._title.text = step.state === 'running' ? `${step.activity}…` : step.title;
                const stateIcon = {done: 'object-select-symbolic', failed: 'dialog-warning-symbolic',
                    denied: 'action-unavailable-symbolic', running: 'content-loading-symbolic'}[step.state];
                item._state.icon_name = stateIcon;
                item.opacity = step.state === 'running' ? 255 : 170;
            }
        }
        // Status line.
        if (exchange.failed) {
            row.status.text = exchange.failed;
            row.status.visible = true;
        } else if (exchange.cancelled) {
            row.status.text = _('Stopped');
            row.status.visible = true;
        } else if (exchange.running && exchange.thinking) {
            row.status.text = _('Thinking…');
            row.status.visible = true;
        } else {
            row.status.visible = false;
        }
        // Footer: sources, retry.
        row.footer.destroy_all_children();
        if (!exchange.running) {
            for (const url of exchange.sources.slice(0, 4)) {
                let host = url;
                try {
                    host = GLib.Uri.parse(url, GLib.UriFlags.NONE).get_host() ?? url;
                } catch {
                    // Keep the URL.
                }
                row.footer.add_child(textButton(host.replace(/^www\./, ''), () => openUri(url), 'islet-source-chip'));
            }
            if (exchange.failed && exchange === this._claude.exchanges.at(-1))
                row.footer.add_child(textButton(_('Retry'), () => this._claude.retry(), 'islet-chip', 'view-refresh-symbolic'));
            if (!exchange.failed && exchange === this._claude.exchanges.at(-1)) {
                const answer = exchange.blocks.filter(b => b.text).map(b => b.text).join('\n\n');
                if (answer) {
                    row.footer.add_child(iconButton('edit-copy-symbolic', _('Copy'), b => copyText(answer, b), 'islet-tool', 12));
                }
            }
        }
        row.footer.visible = row.footer.get_n_children() > 0;
    }

    _syncPermission() {
        const p = this._claude.permission;
        this._permission.destroy_all_children();
        this._permission.visible = Boolean(p);
        if (!p) {
            this._sync();
            return;
        }
        const head = new St.BoxLayout({style_class: 'islet-permission-head'});
        head.add_child(icon('islet:claude', 16, 'islet-claude-mark'));
        const text = new St.BoxLayout({...vertical(), x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        text.add_child(label(p.title, 'islet-permission-title'));
        if (p.detail)
            text.add_child(label(p.detail, 'islet-caption'));
        head.add_child(text);
        const buttons = new St.BoxLayout({style_class: 'islet-permission-buttons', y_align: Clutter.ActorAlign.CENTER});
        buttons.add_child(textButton(_('Deny'), () => this._claude.deny(), 'islet-chip'));
        buttons.add_child(textButton(_('Always'), () => this._claude.allow(true), 'islet-chip'));
        const allow = textButton(_('Allow'), () => this._claude.allow(false), 'islet-chip islet-allow');
        buttons.add_child(allow);
        head.add_child(buttons);
        this._permission.add_child(head);
        if (p.preview) {
            const lines = p.preview.split('\n').filter(l => l.trim());
            const preview = new St.Label({text: lines.slice(0, 2).join('\n') + (lines.length > 2 ? '\n…' : ''),
                style_class: 'islet-permission-preview'});
            preview.clutter_text.ellipsize = 3;
            this._permission.add_child(preview);
        }
        this._permission.opacity = 0;
        this._permission.translation_y = 12;
        this._permission.ease({opacity: 255, translation_y: 0, duration: 220, mode: Clutter.AnimationMode.EASE_OUT_QUINT});
    }

    _scrollToEnd() {
        if (this._scrollId)
            return;
        this._scrollId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._scrollId = 0;
            const adjustment = this._scroll.vadjustment ?? this._scroll.get_vscroll_bar?.()?.get_adjustment();
            if (adjustment)
                adjustment.value = adjustment.upper - adjustment.page_size;
            return GLib.SOURCE_REMOVE;
        });
    }

    onShow() {
        if (this._claude.account === 'unknown' || this._claude.account === 'missing' || this._claude.account === 'signed-out')
            this._claude.checkAccount();
        if (this._input.visible)
            this._entry.grab_key_focus();
    }

    /** Prefills a question (e.g. from the clipboard). */
    prefill(text) {
        this._entry.text = text;
        this._entry.grab_key_focus();
    }

    destroy() {
        if (this._scrollId)
            GLib.source_remove(this._scrollId);
        this._claude.disconnectObject(this);
        this._theme.disconnectObject(this);
        this._settings.disconnectObject(this);
    }
}
