#!/usr/bin/env python3
"""A small MPRIS player on the session bus, for the self-test: it answers like a
real player (Spotify, a browser) and logs every command it receives."""
import sys
import dbus
import dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

ROOT = 'org.mpris.MediaPlayer2'
PLAYER = 'org.mpris.MediaPlayer2.Player'
PATH = '/org/mpris/MediaPlayer2'
TRACKS = [('Midnight City', 'M83', 243_000_000), ('Intro', 'The xx', 128_000_000), ('Teardrop', 'Massive Attack', 330_000_000)]
LOG = sys.argv[1] if len(sys.argv) > 1 else '/tmp/fake-mpris.log'
COVER = LOG + '.cover.png'


def write_cover(path, size=96):
    """A purple-to-pink gradient with a white disc, as PNG, without libraries."""
    import struct
    import zlib
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            t = (x + y) / (2 * size)
            r, g, b = int(120 + 122 * t), int(51 + 38 * t), int(217 - 102 * t)
            if (x - size / 2) ** 2 + (y - size / 2) ** 2 < (size / 4.3) ** 2:
                r, g, b = 245, 240, 250
            row += bytes([r, g, b])
        rows.append(bytes(row))
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(b''.join(rows))) + chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)


write_cover(COVER)


class Player(dbus.service.Object):
    def __init__(self, bus):
        super().__init__(bus, PATH)
        self.status = 'Playing'
        self.track = 0
        self.position = 87_000_000

    def log(self, text):
        with open(LOG, 'a') as f:
            f.write(text + '\n')

    def metadata(self):
        title, artist, length = TRACKS[self.track % len(TRACKS)]
        meta = {
            'mpris:trackid': dbus.ObjectPath(f'/org/islet/track/{self.track}'),
            'xesam:title': dbus.String(title),
            'xesam:artist': dbus.Array([dbus.String(artist)], signature='s'),
            'mpris:length': dbus.Int64(length),
        }
        if COVER:
            meta['mpris:artUrl'] = dbus.String('file://' + COVER)
        return dbus.Dictionary(meta, signature='sv')

    def props(self, iface):
        if iface == ROOT:
            return {'Identity': 'Lecteur', 'DesktopEntry': '', 'CanRaise': False, 'CanQuit': False,
                    'HasTrackList': False, 'SupportedUriSchemes': dbus.Array([], 's'), 'SupportedMimeTypes': dbus.Array([], 's')}
        return {'PlaybackStatus': self.status, 'Metadata': self.metadata(), 'Position': dbus.Int64(self.position),
                'CanGoNext': True, 'CanGoPrevious': True, 'CanPlay': True, 'CanPause': True, 'CanSeek': True,
                'CanControl': True, 'Rate': 1.0, 'Volume': 1.0}

    def changed(self, **values):
        self.PropertiesChanged(PLAYER, values, [])

    @dbus.service.method(dbus.PROPERTIES_IFACE, in_signature='ss', out_signature='v')
    def Get(self, iface, prop):
        return self.props(iface)[prop]

    @dbus.service.method(dbus.PROPERTIES_IFACE, in_signature='s', out_signature='a{sv}')
    def GetAll(self, iface):
        return self.props(iface)

    @dbus.service.method(dbus.PROPERTIES_IFACE, in_signature='ssv')
    def Set(self, iface, prop, value):
        pass

    @dbus.service.signal(dbus.PROPERTIES_IFACE, signature='sa{sv}as')
    def PropertiesChanged(self, iface, changed, invalidated):
        pass

    @dbus.service.signal(PLAYER, signature='x')
    def Seeked(self, position):
        pass

    @dbus.service.method(PLAYER)
    def PlayPause(self):
        self.status = 'Paused' if self.status == 'Playing' else 'Playing'
        self.log('PlayPause')
        self.changed(PlaybackStatus=self.status)

    @dbus.service.method(PLAYER)
    def Play(self):
        self.status = 'Playing'
        self.changed(PlaybackStatus=self.status)

    @dbus.service.method(PLAYER)
    def Pause(self):
        self.status = 'Paused'
        self.changed(PlaybackStatus=self.status)

    @dbus.service.method(PLAYER)
    def Next(self):
        self.track += 1
        self.position = 0
        self.log('Next')
        self.changed(Metadata=self.metadata())

    @dbus.service.method(PLAYER)
    def Previous(self):
        self.track = max(0, self.track - 1)
        self.position = 0
        self.log('Previous')
        self.changed(Metadata=self.metadata())

    @dbus.service.method(PLAYER, in_signature='ox')
    def SetPosition(self, track, position):
        self.position = int(position)
        self.log(f'SetPosition {position}')
        self.Seeked(dbus.Int64(position))

    @dbus.service.method(PLAYER)
    def IsletSilentNext(self):
        """Changes the song without telling anyone, like some browsers do."""
        self.track += 1
        self.position = 42_000_000

    @dbus.service.method(ROOT)
    def Raise(self):
        pass


DBusGMainLoop(set_as_default=True)
bus = dbus.SessionBus()
name = dbus.service.BusName('org.mpris.MediaPlayer2.isletTest', bus)
player = Player(bus)
GLib.MainLoop().run()
