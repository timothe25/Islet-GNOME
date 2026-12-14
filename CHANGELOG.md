# Changelog

## 1.0.0 – 2026-12-14

First version of Islet for GNOME, the Linux counterpart of [Islet for Mac](https://github.com/timothe25/Islet).

- The island lives in GNOME's clock: invisible when nothing happens, a black pill around the clock for live activities, banners under it, and a full panel on click. Right-click keeps GNOME's calendar.
- Around the clock: now playing (every MPRIS player), volume and brightness instead of GNOME's pop-up, charging, timer, Claude at work.
- Banners: notifications instead of GNOME's (Do Not Disturb and full screen respected, critical ones keep GNOME's banner), new song, Bluetooth devices with their battery, screenshots and recordings, finished timer, low battery, Claude's answers and permission requests (Deny / Allow in the banner).
- Tabs: Home (player and week calendar from GNOME's calendars), Notifications, Notes (title, lists, checkboxes; sketches with pen, highlighter, shapes and eraser; Ctrl+Alt+N from anywhere), Controls (volume, screen and keyboard brightness, dark style, night light, eyedropper with Ctrl+Alt+C), Claude (through Claude Code and your Claude account, actions after approval), Timer, Capture.
- Follows GNOME's light/dark style and accent colour, or the album artwork's colour. Three sizes, three animation feels, "Reduce Animation" respected. Spring animations on the compositor's clock.
- Preferences in GNOME's style (libadwaita). English and French.
- GNOME 46 to 51, Wayland and X11. Every version is tested in CI: a headless GNOME Shell runs the island with real pointer and keyboard input, the preferences window, and screenshots of every state.
