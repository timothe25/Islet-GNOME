// SPDX-License-Identifier: MIT
// Claude in the island, through the Claude Code command-line tool and the account
// the user signed in with (or signs in with from the island). No API key is stored;
// questions and answers stay in memory.
//
// One Claude Code process per conversation, kept while it lasts (stopped after a
// while without questions, when the conversation is cleared, or when the extension
// is disabled). Questions go to its standard input, never on its command line.
// Every action that changes something is asked for in the island first, unless the
// user allowed file edits in the preferences, or chose "Always" in this conversation.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

const TOOLS = ['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'WebSearch', 'WebFetch'];
const READ_ONLY_TOOLS = ['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch'];
const IDLE_SECONDS = 15 * 60;

const SYSTEM_PROMPT = [
    'You are opened from the island at the top of the user\'s GNOME desktop (the Islet extension), in a small panel: ' +
    'answer in the user\'s language, directly and briefly, with no preamble or pleasantries. ' +
    'Formatting: simple Markdown (bold, italic, `code`, bullet lists, short code blocks when useful); no tables or headings.',
    'You can read files, search and read web pages, run commands and edit files. ' +
    'Only edit, create or delete files, or run a command that changes something, when the user explicitly asks; ' +
    'each such action is first submitted to them in the island. ' +
    'For a plain question, answer without tools when possible. When you rely on the web, cite sources as Markdown links. ' +
    'After an action, sum up in one or two sentences what you did.',
].join('\n');

export const Models = [
    ['claude-opus-5-5', 'Opus 5.5'],
    ['claude-sonnet-5-5', 'Sonnet 5.5'],
    ['claude-haiku-5-5', 'Haiku 5.5'],
];

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** Where Claude Code usually lives: the shell's PATH often lacks the user's own folders. */
function searchPath() {
    const home = GLib.get_home_dir();
    const extra = [
        `${home}/.local/bin`, `${home}/.claude/local`, `${home}/.npm-global/bin`, `${home}/.bun/bin`,
        `${home}/.volta/bin`, `${home}/bin`, '/usr/local/bin', '/usr/bin', '/bin', '/snap/bin',
    ];
    // nvm: every installed Node version's bin folder.
    try {
        const nvm = Gio.File.new_for_path(`${home}/.nvm/versions/node`);
        const children = nvm.enumerate_children('standard::name', 0, null);
        let info;
        while ((info = children.next_file(null)))
            extra.push(`${nvm.get_path()}/${info.get_name()}/bin`);
        children.close(null);
    } catch {
        // No nvm.
    }
    const current = (GLib.getenv('PATH') ?? '').split(':').filter(Boolean);
    return [...new Set([...current, ...extra])].join(':');
}

export function findClaude() {
    const path = searchPath();
    for (const dir of path.split(':')) {
        const candidate = GLib.build_filenamev([dir, 'claude']);
        if (GLib.file_test(candidate, GLib.FileTest.IS_EXECUTABLE) && !GLib.file_test(candidate, GLib.FileTest.IS_DIR))
            return candidate;
    }
    return null;
}

function launcher(folder) {
    const l = new Gio.SubprocessLauncher({
        flags: Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
    });
    l.setenv('PATH', searchPath(), true);
    // The tool must not believe it runs inside another Claude Code session.
    l.unsetenv('CLAUDECODE');
    l.set_cwd(folder);
    return l;
}

/** Runs the tool once and returns {status, stdout, stderr}. */
function runOnce(tool, args, folder) {
    return new Promise(resolve => {
        try {
            const proc = launcher(folder).spawnv([tool, ...args]);
            proc.communicate_utf8_async(null, null, (p, res) => {
                try {
                    const [, stdout, stderr] = p.communicate_utf8_finish(res);
                    resolve({status: p.get_exit_status(), stdout: stdout ?? '', stderr: stderr ?? ''});
                } catch (e) {
                    resolve({status: -1, stdout: '', stderr: e.message});
                }
            });
        } catch (e) {
            resolve({status: -1, stdout: '', stderr: e.message});
        }
    });
}

function looksLikeAuthError(text) {
    const lower = text.toLowerCase();
    return lower.includes('/login') || lower.includes('not logged in') || lower.includes('invalid api key') ||
        (lower.includes('oauth') && lower.includes('expired')) || lower.includes('authentication');
}

function describeError(text) {
    if (looksLikeAuthError(text))
        return _('Your Claude session expired. Sign in again.');
    const line = text.trim().split('\n').pop() ?? '';
    return line ? line.slice(0, 160) : _('Claude could not finish.');
}

function shortPath(path, folder) {
    if (!path)
        return '';
    if (folder && path.startsWith(`${folder}/`))
        return path.slice(folder.length + 1);
    const home = GLib.get_home_dir();
    return path.startsWith(`${home}/`) ? `~/${path.slice(home.length + 1)}` : path;
}

function hostOf(url) {
    try {
        return GLib.Uri.parse(url, GLib.UriFlags.NONE).get_host() ?? url;
    } catch {
        return url;
    }
}

/**
 * How a tool call reads in the island: icon, title, detail and what it's doing.
 *
 * @param {string} tool - the tool's name
 * @param {object} input - its arguments
 * @param {string} folder - the working folder
 */
export function describeTool(tool, input, folder) {
    const file = shortPath(input.file_path ?? input.path ?? '', folder);
    const name = GLib.path_get_basename(input.file_path ?? input.path ?? '') || file;
    switch (tool) {
    case 'Read':
        return {icon: 'document-open-symbolic', title: _('Read %s').format(name), detail: file, activity: _('Reading %s').format(name)};
    case 'Edit':
    case 'MultiEdit':
        return {icon: 'document-edit-symbolic', title: _('Edited %s').format(name), detail: file, activity: _('Editing %s').format(name)};
    case 'Write':
        return {icon: 'document-new-symbolic', title: _('Wrote %s').format(name), detail: file, activity: _('Writing %s').format(name)};
    case 'Bash': {
        const command = String(input.command ?? '').split('\n')[0];
        const description = input.description ? String(input.description) : command;
        return {icon: 'utilities-terminal-symbolic', title: description, detail: command, activity: description};
    }
    case 'Glob':
        return {icon: 'folder-saved-search-symbolic', title: _('Searched for files'), detail: String(input.pattern ?? ''), activity: _('Looking for files')};
    case 'Grep':
        return {icon: 'edit-find-symbolic', title: _('Searched in files'), detail: String(input.pattern ?? ''), activity: _('Searching in files')};
    case 'WebSearch':
        return {icon: 'web-browser-symbolic', title: _('Searched the web'), detail: String(input.query ?? ''), activity: _('Searching the web')};
    case 'WebFetch':
        return {icon: 'emblem-shared-symbolic', title: _('Read %s').format(hostOf(String(input.url ?? ''))), detail: String(input.url ?? ''), activity: _('Reading %s').format(hostOf(String(input.url ?? '')))};
    default:
        return {icon: 'system-run-symbolic', title: tool, detail: '', activity: tool};
    }
}

/** The question a permission request asks, in words. */
function describePermission(tool, input, folder) {
    const file = shortPath(input.file_path ?? '', folder);
    switch (tool) {
    case 'Edit':
    case 'MultiEdit':
        return {
            title: _('Edit %s?').format(GLib.path_get_basename(input.file_path ?? '') || file),
            detail: file,
            preview: input.new_string ? String(input.new_string).slice(0, 400) : '',
        };
    case 'Write':
        return {
            title: _('Create %s?').format(GLib.path_get_basename(input.file_path ?? '') || file),
            detail: file,
            preview: String(input.content ?? '').slice(0, 400),
        };
    case 'Bash':
        return {
            title: input.description ? _('%s?').format(input.description) : _('Run this command?'),
            detail: '',
            preview: String(input.command ?? ''),
        };
    default: {
        const d = describeTool(tool, input, folder);
        return {title: _('Allow “%s”?').format(d.title), detail: d.detail, preview: ''};
    }
    }
}

let nextId = 0;
function uid() {
    return `b${++nextId}`;
}

/**
 * Account states: 'unknown' | 'checking' | 'missing' (tool not installed) |
 * 'signed-out' | 'signing-in' | 'ready'.
 *
 * Signals: 'changed' (anything in the conversation), 'account', 'permission'
 * (a request appeared or went), 'finished' (an answer ended: {text, failed}).
 */
export class ClaudeService extends EventEmitter {
    constructor(settings) {
        super();
        this._settings = settings;
        this.account = 'unknown';
        this.exchanges = [];
        this.permission = null;
        this._alwaysAllowed = new Set();
        this._session = null;
        this._idleId = 0;
        this._loginProc = null;
        this._cancellable = new Gio.Cancellable();
    }

    get folder() {
        const saved = this._settings.get_string('claude-folder');
        if (saved && GLib.file_test(saved, GLib.FileTest.IS_DIR))
            return saved;
        return GLib.get_home_dir();
    }

    set folder(path) {
        this._settings.set_string('claude-folder', path === GLib.get_home_dir() ? '' : path);
        this._endSession();
        this.emit('changed');
    }

    get busy() {
        return this.exchanges.at(-1)?.running ?? false;
    }

    // MARK: Account

    async checkAccount() {
        if (this.account === 'checking' || this.account === 'signing-in')
            return;
        const tool = findClaude();
        if (!tool) {
            this._setAccount('missing');
            return;
        }
        this._setAccount('checking');
        const result = await runOnce(tool, ['auth', 'status', '--json'], GLib.get_tmp_dir());
        if (this._cancellable.is_cancelled())
            return;
        try {
            const json = JSON.parse(result.stdout);
            this.email = json.email ?? json.account?.email ?? json.user?.email ?? json.emailAddress ?? null;
            this._setAccount(json.loggedIn ? 'ready' : 'signed-out');
        } catch {
            this._setAccount(result.status === 0 ? 'ready' : 'signed-out');
        }
    }

    /** Browser sign-in with the user's Claude account. */
    signIn() {
        const tool = findClaude();
        if (!tool || this._loginProc)
            return;
        try {
            this._loginProc = launcher(GLib.get_tmp_dir()).spawnv([tool, 'auth', 'login', '--claudeai']);
        } catch {
            return;
        }
        this._setAccount('signing-in');
        this._loginProc.wait_async(this._cancellable, (proc, res) => {
            try {
                proc.wait_finish(res);
            } catch {
                return; // Cancelled: the extension is going away.
            }
            this._loginProc = null;
            this.account = 'unknown';
            this.checkAccount();
        });
    }

    /** Signs out of Claude Code (the same account the terminal uses). */
    async signOut() {
        const tool = findClaude();
        if (!tool)
            return;
        this.clear();
        this._setAccount('checking');
        await runOnce(tool, ['auth', 'logout'], GLib.get_tmp_dir());
        if (this._cancellable.is_cancelled())
            return;
        this.email = null;
        this.account = 'unknown';
        await this.checkAccount();
    }

    cancelSignIn() {
        this._loginProc?.force_exit();
    }

    _setAccount(state) {
        if (this.account === state)
            return;
        this.account = state;
        this.emit('account');
    }

    // MARK: Conversation

    ask(question, label = null) {
        question = question.trim();
        if (!question || this.busy)
            return;
        const tool = findClaude();
        if (!tool) {
            this._setAccount('missing');
            return;
        }
        const settingsKey = this._settingsKey();
        if (!this._session || this._session.settings !== settingsKey) {
            if (!this._startSession(tool)) {
                this.exchanges.push({id: uid(), question, label, blocks: [], running: false,
                    failed: _('Could not start Claude Code.'), sources: []});
                this.emit('changed');
                return;
            }
        }
        const exchange = {id: uid(), question, label, blocks: [], running: true, thinking: true,
            failed: null, cancelled: false, sources: [], started: GLib.get_monotonic_time()};
        this.exchanges.push(exchange);
        this._current = exchange;
        this._session.send({
            type: 'user', message: {role: 'user', content: question},
            parent_tool_use_id: null, session_id: 'default',
        });
        this._touch();
        this.emit('changed');
    }

    stop() {
        const exchange = this._current;
        if (!exchange?.running)
            return;
        if (this.permission)
            this._respond(this.permission, false, 'The user stopped the task.');
        exchange.running = false;
        exchange.cancelled = true;
        exchange.thinking = false;
        this._settleSteps(exchange, 'failed');
        this._current = null;
        this._session?.send({type: 'control_request', request_id: GLib.uuid_string_random(), request: {subtype: 'interrupt'}});
        this.emit('changed');
    }

    clear() {
        this._endSession();
        this._alwaysAllowed.clear();
        this.exchanges = [];
        this._current = null;
        this.emit('changed');
    }

    retry() {
        const last = this.exchanges.at(-1);
        if (!last || last.running)
            return;
        this.exchanges.pop();
        this.ask(last.question, last.label);
    }

    // MARK: Permissions

    allow(always = false) {
        if (!this.permission)
            return;
        if (always)
            this._alwaysAllowed.add(permissionGroup(this.permission.tool));
        this._respond(this.permission, true);
    }

    deny() {
        if (!this.permission)
            return;
        this._respond(this.permission, false,
            'The user refused this action. Do not retry it another way; ask them how to continue if needed.');
    }

    _respond(request, allow, message = '') {
        const response = allow
            ? {behavior: 'allow', updatedInput: request.input}
            : {behavior: 'deny', message};
        this._session?.send({type: 'control_response', response: {subtype: 'success', request_id: request.id, response}});
        if (!allow && this._current) {
            const step = [...this._current.blocks].reverse().find(b => b.step?.state === 'running');
            if (step)
                step.step.state = 'denied';
        }
        if (this.permission?.id === request.id) {
            this.permission = null;
            this.emit('permission');
        }
        this.emit('changed');
    }

    // MARK: Session

    _settingsKey() {
        return ['claude-model', 'claude-effort', 'claude-autonomy'].map(k => this._settings.get_string(k)).join('|') +
            `|${this.folder}`;
    }

    _startSession(tool) {
        this._endSession();
        const autonomy = this._settings.get_string('claude-autonomy');
        const args = [
            '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
            '--include-partial-messages', '--no-session-persistence',
            '--tools', TOOLS.join(','),
            '--allowedTools', READ_ONLY_TOOLS.join(','),
            '--permission-prompt-tool', 'stdio',
            '--permission-mode', autonomy === 'accept-edits' ? 'acceptEdits' : 'default',
            '--strict-mcp-config', '--disable-slash-commands', '--setting-sources', '',
            '--model', this._settings.get_string('claude-model'),
            '--effort', this._settings.get_string('claude-effort'),
            '--append-system-prompt', SYSTEM_PROMPT,
        ];
        const folder = this.folder;
        try {
            this._session = new AgentSession(tool, args, folder, this._settingsKey(),
                event => this._handle(event), (session, status, stderr) => this._ended(session, status, stderr));
            return true;
        } catch (e) {
            console.warn(`Islet: Claude Code could not start: ${e.message}`);
            this._session = null;
            return false;
        }
    }

    _endSession() {
        if (this._idleId) {
            GLib.source_remove(this._idleId);
            this._idleId = 0;
        }
        this._session?.terminate();
        this._session = null;
        if (this.permission) {
            this.permission = null;
            this.emit('permission');
        }
    }

    /** Stops the process after a while without questions; the next one starts afresh. */
    _touch() {
        if (this._idleId)
            GLib.source_remove(this._idleId);
        this._idleId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, IDLE_SECONDS, () => {
            this._idleId = 0;
            if (!this.busy)
                this._endSession();
            return GLib.SOURCE_REMOVE;
        });
    }

    _ended(session, status, stderr) {
        if (session !== this._session)
            return;
        this._session = null;
        if (this.permission) {
            this.permission = null;
            this.emit('permission');
        }
        const exchange = this._current;
        this._current = null;
        if (!exchange?.running)
            return;
        exchange.running = false;
        exchange.thinking = false;
        const answer = exchange.blocks.some(b => b.text);
        if (status === 0 && answer) {
            this._settleSteps(exchange, 'done');
        } else {
            if (looksLikeAuthError(stderr))
                this._setAccount('signed-out');
            exchange.failed = stderr.trim() ? describeError(stderr) : _('Claude did not answer.');
            this._settleSteps(exchange, 'failed');
        }
        this.emit('changed');
        this.emit('finished', {text: lastText(exchange), failed: Boolean(exchange.failed)});
    }

    _settleSteps(exchange, state) {
        for (const block of exchange.blocks) {
            if (block.step?.state === 'running')
                block.step.state = state;
        }
    }

    _handle(event) {
        const exchange = this._current;
        switch (event.type) {
        case 'thinking':
            if (exchange)
                exchange.thinking = true;
            break;
        case 'text-start':
            if (exchange) {
                exchange.thinking = false;
                exchange.blocks.push({id: uid(), text: ''});
            }
            break;
        case 'text': {
            if (!exchange)
                return;
            exchange.thinking = false;
            let last = exchange.blocks.at(-1);
            if (!last || last.text === undefined) {
                last = {id: uid(), text: ''};
                exchange.blocks.push(last);
            }
            last.text += event.text;
            break;
        }
        case 'tool-start':
            if (exchange) {
                exchange.thinking = false;
                exchange.blocks.push({id: event.id, step: {tool: event.name, ...describeTool(event.name, {}, ''), state: 'running'}});
            }
            break;
        case 'tool-input': {
            const block = exchange?.blocks.find(b => b.id === event.id);
            const description = describeTool(event.name, event.input, this.folder);
            if (block)
                Object.assign(block.step, description);
            else
                exchange?.blocks.push({id: event.id, step: {tool: event.name, ...description, state: 'running'}});
            if (event.name === 'WebFetch' && event.input.url && exchange && !exchange.sources.includes(event.input.url))
                exchange.sources.push(String(event.input.url));
            break;
        }
        case 'tool-result': {
            const block = exchange?.blocks.find(b => b.id === event.id);
            if (block?.step && block.step.state !== 'denied') {
                block.step.state = event.isError ? 'failed' : 'done';
                block.step.output = event.output;
            }
            if (exchange)
                exchange.thinking = true;
            break;
        }
        case 'permission': {
            const group = permissionGroup(event.tool);
            if (this._alwaysAllowed.has(group)) {
                this._session?.send({type: 'control_response', response: {
                    subtype: 'success', request_id: event.id, response: {behavior: 'allow', updatedInput: event.input},
                }});
                return;
            }
            this.permission = {id: event.id, tool: event.tool, input: event.input,
                ...describePermission(event.tool, event.input, this.folder)};
            this.emit('permission');
            break;
        }
        case 'rate-limited':
            if (exchange) {
                exchange.running = false;
                exchange.failed = _('Usage limit reached. Try again later.');
                this._settleSteps(exchange, 'failed');
                this._current = null;
            }
            break;
        case 'result':
            this._touch();
            if (!exchange)
                return;
            exchange.running = false;
            exchange.thinking = false;
            if (event.isError) {
                exchange.failed = describeError(event.text);
                if (looksLikeAuthError(event.text))
                    this._setAccount('signed-out');
                this._settleSteps(exchange, 'failed');
            } else {
                if (!exchange.blocks.some(b => b.text) && event.text)
                    exchange.blocks.push({id: uid(), text: event.text});
                this._settleSteps(exchange, 'done');
                if (this.account !== 'ready')
                    this._setAccount('ready');
            }
            for (const url of markdownLinks(lastText(exchange))) {
                if (!exchange.sources.some(s => hostOf(s) === hostOf(url)))
                    exchange.sources.push(url);
            }
            this._current = null;
            this.emit('changed');
            this.emit('finished', {text: lastText(exchange), failed: Boolean(exchange.failed)});
            return;
        }
        this.emit('changed');
    }

    destroy() {
        this._cancellable.cancel();
        this._endSession();
        this._loginProc?.force_exit();
        this._loginProc = null;
    }
}

function permissionGroup(tool) {
    return ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool) ? 'edits' : tool;
}

function lastText(exchange) {
    return [...exchange.blocks].reverse().find(b => b.text)?.text ?? '';
}

function markdownLinks(text) {
    return [...text.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map(m => m[1]);
}

/** One Claude Code process speaking stream-json on its standard input and output. */
class AgentSession {
    constructor(tool, args, folder, settings, emit, onExit) {
        this.settings = settings;
        this._emit = emit;
        this._cancellable = new Gio.Cancellable();
        this._proc = launcher(folder).spawnv([tool, ...args]);
        this._stdin = this._proc.get_stdin_pipe();
        this._stdout = new Gio.DataInputStream({base_stream: this._proc.get_stdout_pipe(), close_base_stream: true});
        this._stderr = new Gio.DataInputStream({base_stream: this._proc.get_stderr_pipe(), close_base_stream: true});
        this._errorText = '';
        this._streamed = new Set();
        this._message = '';
        this._toolNames = new Map();
        this._queue = Promise.resolve();
        this._readLines(this._stdout, line => this._parse(line));
        this._readLines(this._stderr, line => {
            if (this._errorText.length < 4000)
                this._errorText += `${line}\n`;
        });
        this._proc.wait_async(null, () => {
            // After the last output lines.
            this._exitId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
                this._exitId = 0;
                if (!this._terminated)
                    onExit(this, this._proc.get_if_exited() ? this._proc.get_exit_status() : -1, this._errorText);
                return GLib.SOURCE_REMOVE;
            });
        });
        this.send({type: 'control_request', request_id: GLib.uuid_string_random(), request: {subtype: 'initialize'}});
    }

    _readLines(stream, onLine) {
        stream.read_line_async(GLib.PRIORITY_DEFAULT, this._cancellable, (s, res) => {
            let line;
            try {
                [line] = s.read_line_finish(res);
            } catch {
                return;
            }
            if (line === null)
                return; // End of output.
            onLine(decoder.decode(line));
            this._readLines(stream, onLine);
        });
    }

    send(message) {
        if (this._terminated)
            return;
        const bytes = encoder.encode(`${JSON.stringify(message)}\n`);
        // Writes are chained: two messages never interleave.
        this._queue = this._queue.then(() => new Promise(resolve => {
            this._stdin.write_bytes_async(new GLib.Bytes(bytes), GLib.PRIORITY_DEFAULT, null, (s, res) => {
                try {
                    s.write_bytes_finish(res);
                } catch {
                    // The tool quit: its exit is handled elsewhere.
                }
                resolve();
            });
        }));
    }

    terminate() {
        this._terminated = true;
        if (this._exitId) {
            GLib.source_remove(this._exitId);
            this._exitId = 0;
        }
        this._cancellable.cancel();
        try {
            this._stdin.close(null);
        } catch {
            // Already closed.
        }
        this._proc.force_exit();
    }

    _parse(line) {
        let json;
        try {
            json = JSON.parse(line);
        } catch {
            return;
        }
        switch (json.type) {
        case 'stream_event': {
            const event = json.event ?? {};
            if (event.type === 'message_start') {
                this._message = event.message?.id ?? '';
            } else if (event.type === 'content_block_start') {
                const block = event.content_block ?? {};
                if (block.type === 'thinking' || block.type === 'redacted_thinking') {
                    this._emit({type: 'thinking'});
                } else if (block.type === 'text') {
                    this._emit({type: 'text-start'});
                } else if (block.type === 'tool_use' && block.id) {
                    this._toolNames.set(block.id, block.name);
                    this._emit({type: 'tool-start', id: block.id, name: block.name});
                }
            } else if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
                this._streamed.add(this._message);
                this._emit({type: 'text', text: event.delta.text ?? ''});
            }
            break;
        }
        case 'assistant': {
            const message = json.message ?? {};
            for (const item of message.content ?? []) {
                if (item.type === 'tool_use' && item.id) {
                    this._toolNames.set(item.id, item.name);
                    this._emit({type: 'tool-input', id: item.id, name: item.name, input: item.input ?? {}});
                } else if (item.type === 'text' && !this._streamed.has(message.id ?? '') && item.text) {
                    this._emit({type: 'text', text: item.text});
                }
            }
            break;
        }
        case 'user':
            for (const item of json.message?.content ?? []) {
                if (item?.type !== 'tool_result' || !item.tool_use_id)
                    continue;
                let text = typeof item.content === 'string' ? item.content
                    : (item.content ?? []).map(p => p.text ?? '').join('\n');
                text = text.split('\n').slice(0, 6).join('\n').slice(0, 600);
                this._emit({type: 'tool-result', id: item.tool_use_id, isError: Boolean(item.is_error), output: text});
            }
            break;
        case 'control_request': {
            const request = json.request ?? {};
            if (request.subtype === 'can_use_tool' && json.request_id && request.tool_name)
                this._emit({type: 'permission', id: json.request_id, tool: request.tool_name, input: request.input ?? {}});
            break;
        }
        case 'rate_limit_event':
            if (json.rate_limit_info?.status === 'rejected')
                this._emit({type: 'rate-limited'});
            break;
        case 'result':
            this._streamed.clear();
            this._emit({type: 'result', isError: Boolean(json.is_error), text: String(json.result ?? json.subtype ?? '')});
            break;
        }
    }
}
