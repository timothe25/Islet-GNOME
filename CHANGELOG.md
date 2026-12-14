# Changelog

## 1.0.2 – 2026-12-14

- **Smoother animations**: springs damped to settle without any shiver, timed on the frame clock; content stays exactly in place while the island morphs (checked on every painted frame in CI); calmer hover swell, with leaving confirmed a moment later so the edge doesn't flicker.
- **No shadow left on the wallpaper** once the island has closed.
- **Eyedropper** in Capture works exactly like in Controls: HEX / RGB / HSL (shared), click the colour or its code to copy, and recent colours now work (a click makes one current and copies it).
- **Copy confirmations**: every copy button pops a green check.
- **Sketch copy** holds the whole drawing, even below the visible page.
- **Claude menu** next to the input: model, reasoning, actions, and sign in / sign out.
- **Calendar**: arrows change the week, a click on a day shows its events, the date goes back to today.
- **Equaliser** bars never freeze while music plays.

## 1.0.1 – 2026-12-14

- **Eyedropper no longer freezes the desktop** (GNOME 50+): it now uses GNOME's own colour picker, with its magnifier.
- **Player controls work**: a page left over from the previous tab stayed on top of the new one when the island opened, and caught the clicks (play, next, timer…).
- **Song position** no longer shows random values before the player first answers.
- **Sketches**: the brush no longer fills the page, and its three sizes work.
- **Hover**: smooth swell with a little bounce, the idle island shows itself as a black pill around the clock, and the pointer becomes a hand. The island's shape is drawn by its own layer, so animations no longer restyle the whole content on every frame.
- **Calendar**: today's circle is round and centred.
- GNOME 46–49: the pointer cursor uses the name each version knows (an unknown one makes GNOME Shell abort).
- Tests: a real MPRIS player in CI, real clicks on play, next, timer presets, brush size, drawing and the eyedropper.

## 1.0.0 – 2026-12-14

First version of Islet for GNOME, the Linux counterpart of [Islet for Mac](https://github.com/timothe25/Islet).

- The island lives in GNOME's clock: invisible when nothing happens, a black pill around the clock for live activities, banners under it, and a full panel on click. Right-click keeps GNOME's calendar.
- Around the clock: now playing (every MPRIS player), volume and brightness instead of GNOME's pop-up, charging, timer, Claude at work.
- Banners: notifications instead of GNOME's (Do Not Disturb and full screen respected, critical ones keep GNOME's banner), new song, Bluetooth devices with their battery, screenshots and recordings, finished timer, low battery, Claude's answers and permission requests (Deny / Allow in the banner).
- Tabs: Home (player and week calendar from GNOME's calendars), Notifications, Notes (title, lists, checkboxes; sketches with pen, highlighter, shapes and eraser; Ctrl+Alt+N from anywhere), Controls (volume, screen and keyboard brightness, dark style, night light, eyedropper with Ctrl+Alt+C), Claude (through Claude Code and your Claude account, actions after approval), Timer, Capture.
- Follows GNOME's light/dark style and accent colour, or the album artwork's colour. Three sizes, three animation feels, "Reduce Animation" respected. Spring animations on the compositor's clock.
- Preferences in GNOME's style (libadwaita). English and French.
- GNOME 46 to 51, Wayland and X11. Every version is tested in CI: a headless GNOME Shell runs the island with real pointer and keyboard input, the preferences window, and screenshots of every state.
