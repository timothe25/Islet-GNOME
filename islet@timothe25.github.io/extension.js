// SPDX-License-Identifier: MIT
// Islet: a Dynamic Island for GNOME, born from the clock in the top bar.

import GLib from 'gi://GLib';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {Controller} from './lib/controller.js';

export default class IsletExtension extends Extension {
    enable() {
        this._controller = new Controller(this);
        // <selftest> Development only: the CI drives the island and saves screenshots.
        const selftest = GLib.getenv('ISLET_SELFTEST');
        if (selftest) {
            import('./lib/selftest.js')
                .then(m => m.run(this._controller, selftest))
                .catch(e => console.error(`Islet selftest: ${e.message}\n${e.stack}`));
        }
        // </selftest>
    }

    disable() {
        this._controller?.destroy();
        this._controller = null;
    }
}
