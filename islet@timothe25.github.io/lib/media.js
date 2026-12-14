// SPDX-License-Identifier: MIT
// Now playing, from every MPRIS player on the session bus (Spotify, Firefox,
// Chromium, VLC, Rhythmbox, Lollypop, mpv with mpv-mpris…).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GdkPixbuf from 'gi://GdkPixbuf';
import Soup from 'gi://Soup?version=3.0';
import {EventEmitter} from 'resource:///org/gnome/shell/misc/signals.js';

import {accentFromPixbuf} from './theme.js';

const PREFIX = 'org.mpris.MediaPlayer2.';
const PATH = '/org/mpris/MediaPlayer2';

const PlayerIface = `<node>
<interface name="org.mpris.MediaPlayer2.Player">
  <method name="PlayPause"/>
  <method name="Next"/>
  <method name="Previous"/>
  <method name="SetPosition">
    <arg type="o" direction="in"/>
    <arg type="x" direction="in"/>
  </method>
  <property name="PlaybackStatus" type="s" access="read"/>
  <property name="Metadata" type="a{sv}" access="read"/>
  <property name="CanGoNext" type="b" access="read"/>
  <property name="CanGoPrevious" type="b" access="read"/>
  <property name="CanSeek" type="b" access="read"/>
  <signal name="Seeked"><arg type="x"/></signal>
</interface>
</node>`;

const RootIface = `<node>
<interface name="org.mpris.MediaPlayer2">
  <method name="Raise"/>
  <property name="Identity" type="s" access="read"/>
  <property name="DesktopEntry" type="s" access="read"/>
  <property name="CanRaise" type="b" access="read"/>
</interface>
</node>`;

const PlayerProxy = Gio.DBusProxy.makeProxyWrapper(PlayerIface);
const RootProxy = Gio.DBusProxy.makeProxyWrapper(RootIface);

const MAX_LENGTH = 48 * 3600 * 1e6;

/** A song's length in µs, or 0 when the player gives nothing usable (streams, bad values). */
function sanitizeLength(value) {
    const length = Number(value);
    return Number.isFinite(length) && length > 0 && length < MAX_LENGTH ? length : 0;
}

function clampPosition(position, length) {
    if (!Number.isFinite(position) || position < 0)
        return 0;
    return length > 0 ? Math.min(position, length) : Math.min(position, MAX_LENGTH);
}

/** One player on the bus. */
class Player extends EventEmitter {
    constructor(busName, cancellable) {
        super();
        this.busName = busName;
        this.lastActive = 0;
        this._ready = 0;
        const done = () => {
            if (++this._ready === 2)
                this._sync(true);
        };
        this._player = new PlayerProxy(Gio.DBus.session, busName, PATH, (proxy, error) => {
            if (error) {
                this.failed = true;
                return;
            }
            proxy.connectObject('g-properties-changed', () => this._sync(false), this);
            this._seekedId = proxy.connectSignal('Seeked', (_p, _s, [position]) => {
                this._position = position;
                this._positionAt = GLib.get_monotonic_time();
                this.emit('seeked');
            });
            done();
        }, cancellable, Gio.DBusProxyFlags.GET_INVALIDATED_PROPERTIES);
        this._root = new RootProxy(Gio.DBus.session, busName, PATH, (_proxy, error) => {
            if (!error)
                done();
            else
                this.failed = true;
        }, cancellable);
        this.title = '';
        this.artist = '';
        this.album = '';
        this.artUrl = '';
        this.trackId = '';
        this.length = 0;
        this.status = 'Stopped';
        this._position = 0;
        // Never 0: the extrapolated position would count from the boot.
        this._positionAt = GLib.get_monotonic_time();
    }

    get identity() {
        return this._root?.Identity || this.busName.slice(PREFIX.length).split('.')[0];
    }

    get desktopEntry() {
        return this._root?.DesktopEntry ?? '';
    }

    get playing() {
        return this.status === 'Playing';
    }

    get canNext() {
        return this._player?.CanGoNext ?? false;
    }

    get canPrevious() {
        return this._player?.CanGoPrevious ?? false;
    }

    get canSeek() {
        return (this._player?.CanSeek ?? false) && this.length > 0;
    }

    _sync(initial, fresh = null) {
        if (!this._player)
            return;
        // `fresh` comes straight from the player (GetAll); otherwise the proxy's cache.
        const meta = fresh?.Metadata ?? this._player.Metadata ?? {};
        const get = key => meta[key]?.deepUnpack?.() ?? meta[key];
        const artist = get('xesam:artist');
        const before = `${this.trackId}|${this.title}|${this.artist}`;
        this.title = String(get('xesam:title') ?? '');
        this.artist = Array.isArray(artist) ? artist.join(', ') : String(artist ?? '');
        this.album = String(get('xesam:album') ?? '');
        this.artUrl = String(get('mpris:artUrl') ?? '');
        this.trackId = String(get('mpris:trackid') ?? '');
        this.length = sanitizeLength(get('mpris:length'));
        const status = fresh?.PlaybackStatus ?? this._player.PlaybackStatus ?? 'Stopped';
        if (status !== this.status) {
            // Freeze the position where it is before the state changes.
            this._position = this.position;
            this._positionAt = GLib.get_monotonic_time();
            this.status = status;
            if (status === 'Playing')
                this.lastActive = GLib.get_monotonic_time();
            this.refreshPosition();
        }
        const trackChanged = before !== `${this.trackId}|${this.title}|${this.artist}`;
        if (trackChanged) {
            this._position = 0;
            this._positionAt = GLib.get_monotonic_time();
            this.refreshPosition();
        }
        this.emit('changed', {initial, trackChanged});
    }

    /** Position in microseconds, extrapolated while playing. */
    get position() {
        const base = Math.max(0, Number(this._position) || 0);
        if (!this.playing)
            return Math.min(base, this.length || Infinity);
        const elapsed = Math.max(0, GLib.get_monotonic_time() - this._positionAt);
        return Math.min(base + elapsed, this.length || Infinity);
    }

    /**
     * Reads everything again from the player itself. Some players (browsers
     * especially) don't always announce a new song: the island would show the
     * previous one's length. Called when the island opens.
     */
    refresh() {
        Gio.DBus.session.call(this.busName, PATH, 'org.freedesktop.DBus.Properties', 'GetAll',
            new GLib.Variant('(s)', ['org.mpris.MediaPlayer2.Player']),
            null, Gio.DBusCallFlags.NONE, 1000, null, (conn, res) => {
                let props;
                try {
                    [props] = conn.call_finish(res).deepUnpack();
                } catch {
                    this.refreshPosition();
                    return;
                }
                const fresh = {
                    Metadata: props.Metadata?.deepUnpack?.() ?? null,
                    PlaybackStatus: props.PlaybackStatus?.deepUnpack?.() ?? null,
                };
                if (fresh.Metadata)
                    this._sync(false, fresh);
                const position = props.Position?.deepUnpack?.();
                if (Number.isFinite(Number(position))) {
                    this._position = clampPosition(Number(position), this.length);
                    this._positionAt = GLib.get_monotonic_time();
                    this.emit('seeked');
                } else {
                    this.refreshPosition();
                }
            });
    }

    /** Players don't signal position changes: ask (only while the island is open). */
    refreshPosition() {
        Gio.DBus.session.call(this.busName, PATH, 'org.freedesktop.DBus.Properties', 'Get',
            new GLib.Variant('(ss)', ['org.mpris.MediaPlayer2.Player', 'Position']),
            null, Gio.DBusCallFlags.NONE, 1000, null, (conn, res) => {
                try {
                    const [value] = conn.call_finish(res).deepUnpack();
                    this._position = clampPosition(Number(value.deepUnpack()), this.length);
                    this._positionAt = GLib.get_monotonic_time();
                    this.emit('seeked');
                } catch {
                    // Some players don't expose the position.
                }
            });
    }

    _call(method) {
        if (!this._player) {
            console.warn(`Islet: ${this.busName} is not ready for ${method}`);
            return;
        }
        this._player[`${method}Async`]().catch(e => console.warn(`Islet: ${method} on ${this.busName}: ${e.message}`));
    }

    playPause() {
        this._call('PlayPause');
    }

    next() {
        this._call('Next');
    }

    previous() {
        this._call('Previous');
    }

    seek(fraction) {
        if (!this.canSeek)
            return;
        const target = Math.round(Math.max(0, Math.min(1, fraction)) * this.length);
        const track = this.trackId || '/org/mpris/MediaPlayer2/TrackList/NoTrack';
        this._player.SetPositionAsync(track, target).catch(() => {});
        this._position = target;
        this._positionAt = GLib.get_monotonic_time();
    }

    raise() {
        if (this._root?.CanRaise) {
            this._root.RaiseAsync().catch(() => {});
            return;
        }
        const id = this.desktopEntry;
        if (id) {
            try {
                Gio.DesktopAppInfo.new(`${id}.desktop`)?.launch([], null);
            } catch {
                // Not installed as a desktop app.
            }
        }
    }

    destroy() {
        if (this._player) {
            this._player.disconnectObject(this);
            if (this._seekedId)
                this._player.disconnectSignal(this._seekedId);
        }
        this._player = null;
        this._root = null;
    }
}

/**
 * Follows every player and exposes the one that matters: the one playing, or the
 * last one that played.
 *
 * Signals: 'changed' (player or its state), 'track-changed' (a new song started),
 * 'artwork' (the current artwork file is ready).
 */
export class MediaService extends EventEmitter {
    constructor() {
        super();
        this._players = new Map();
        this._cancellable = new Gio.Cancellable();
        this.current = null;
        this.artwork = null; // Gio.File of the current artwork
        this.artworkColor = null;
        this._artKey = '';
        this._session = null;

        this._nameWatch = Gio.DBus.session.signal_subscribe('org.freedesktop.DBus',
            'org.freedesktop.DBus', 'NameOwnerChanged', '/org/freedesktop/DBus', 'org.mpris.MediaPlayer2',
            Gio.DBusSignalFlags.MATCH_ARG0_NAMESPACE, (_c, _s, _p, _i, _sig, params) => {
                const [name, oldOwner, newOwner] = params.deepUnpack();
                if (!name.startsWith(PREFIX))
                    return;
                if (oldOwner)
                    this._remove(name);
                if (newOwner)
                    this._add(name);
            });

        Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
            'ListNames', null, null, Gio.DBusCallFlags.NONE, -1, this._cancellable, (conn, res) => {
                try {
                    const [names] = conn.call_finish(res).deepUnpack();
                    names.filter(n => n.startsWith(PREFIX)).forEach(n => this._add(n));
                } catch (e) {
                    if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.warn(`Islet: listing players failed: ${e.message}`);
                }
            });
    }

    _add(name) {
        // playerctld mirrors the other players: it would show every song twice.
        if (this._players.has(name) || name === `${PREFIX}playerctld`)
            return;
        const player = new Player(name, this._cancellable);
        this._players.set(name, player);
        player.connectObject('changed', (_p, info) => this._onPlayerChanged(player, info),
            'seeked', () => player === this.current && this.emit('position'), this);
    }

    _remove(name) {
        const player = this._players.get(name);
        if (!player)
            return;
        this._players.delete(name);
        player.disconnectObject(this);
        player.destroy();
        if (player === this.current)
            this._choose();
    }

    _onPlayerChanged(player, {initial, trackChanged}) {
        const previous = this.current;
        this._choose();
        if (player !== this.current)
            return;
        if (previous !== player || trackChanged)
            this._loadArtwork();
        this.emit('changed');
        if (trackChanged && !initial && player.title && player.playing)
            this.emit('track-changed');
    }

    _choose() {
        const candidates = [...this._players.values()].filter(p => p.title);
        const playing = candidates.filter(p => p.playing).sort((a, b) => b.lastActive - a.lastActive);
        let next = playing[0] ?? null;
        // Keep a paused player only while it stays the last one used.
        if (!next && this.current && candidates.includes(this.current) && this.current.status === 'Paused')
            next = this.current;
        if (next !== this.current) {
            this.current = next;
            this._loadArtwork();
            this.emit('changed');
        }
    }

    // MARK: Artwork

    _loadArtwork() {
        const url = this.current?.artUrl ?? '';
        if (url === this._artKey)
            return;
        this._artKey = url;
        if (!url) {
            this._setArtwork(null);
            return;
        }
        if (url.startsWith('file://')) {
            this._setArtwork(Gio.File.new_for_uri(url));
        } else if (url.startsWith('https://') || url.startsWith('http://')) {
            this._download(url);
        } else if (url.startsWith('data:image/')) {
            this._saveData(url);
        } else {
            this._setArtwork(null);
        }
    }

    static _cacheDir() {
        const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'islet', 'artwork']);
        GLib.mkdir_with_parents(dir, 0o700);
        return dir;
    }

    _cacheFile(url) {
        const name = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, url, -1);
        return Gio.File.new_for_path(GLib.build_filenamev([MediaService._cacheDir(), name]));
    }

    _download(url) {
        const file = this._cacheFile(url);
        if (file.query_exists(null)) {
            this._setArtwork(file);
            return;
        }
        this._session ??= new Soup.Session({timeout: 10, max_conns: 2});
        const message = Soup.Message.new('GET', url);
        if (!message) {
            this._setArtwork(null);
            return;
        }
        this._session.send_and_read_async(message, GLib.PRIORITY_LOW, this._cancellable, (session, res) => {
            try {
                const bytes = session.send_and_read_finish(res);
                if (message.get_status() !== Soup.Status.OK || bytes.get_size() > 8 * 1024 * 1024)
                    throw new Error(`HTTP ${message.get_status()}`);
                file.replace_contents_bytes_async(bytes, null, false, Gio.FileCreateFlags.PRIVATE, this._cancellable, (f, r) => {
                    try {
                        f.replace_contents_finish(r);
                    } catch {
                        return;
                    }
                    MediaService._pruneCache();
                    if (url === this._artKey)
                        this._setArtwork(file);
                });
            } catch (e) {
                if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    return;
                if (url === this._artKey)
                    this._setArtwork(null);
            }
        });
    }

    _saveData(url) {
        try {
            const comma = url.indexOf(',');
            const data = GLib.base64_decode(url.slice(comma + 1));
            const file = this._cacheFile(url);
            file.replace_contents(data, null, false, Gio.FileCreateFlags.PRIVATE, null);
            this._setArtwork(file);
        } catch {
            this._setArtwork(null);
        }
    }

    /** Keeps the 40 most recent covers. */
    static _pruneCache() {
        try {
            const dir = Gio.File.new_for_path(MediaService._cacheDir());
            const files = [];
            const enumerator = dir.enumerate_children('standard::name,time::modified', 0, null);
            let info;
            while ((info = enumerator.next_file(null)))
                files.push([info.get_name(), info.get_attribute_uint64('time::modified')]);
            enumerator.close(null);
            files.sort((a, b) => b[1] - a[1]);
            for (const [name] of files.slice(40))
                dir.get_child(name).delete(null);
        } catch {
            // Best effort.
        }
    }

    _setArtwork(file) {
        this.artwork = file;
        this.artworkColor = null;
        if (file) {
            try {
                const pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(file.get_path(), 48, 48, true);
                this.artworkColor = accentFromPixbuf(pixbuf);
            } catch {
                this.artwork = null;
            }
        }
        this.emit('artwork');
    }

    destroy() {
        this._cancellable.cancel();
        Gio.DBus.session.signal_unsubscribe(this._nameWatch);
        for (const player of this._players.values()) {
            player.disconnectObject(this);
            player.destroy();
        }
        this._players.clear();
        this._session?.abort();
        this._session = null;
        this.current = null;
    }
}
