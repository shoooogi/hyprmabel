// CLI entry point for `gjs -m`; kept separate so daemon imports of cli.js have no side effects.
import GLib from 'gi://GLib';
import System from 'system';
import {runCLI} from './cli.js';

// Async Gio callbacks only fire while a main loop runs; gjs -m doesn't iterate one by itself.
const loop = GLib.MainLoop.new(null, false);
runCLI(System.programArgs)
    .then(code => { loop.quit(); System.exit(code); })
    .catch(e => {
        printerr(`CLI error: ${e}`);
        loop.quit();
        System.exit(1);
    });
loop.run();
