// Self-check for windowCoversMonitor (run: gjs -m test-window-covers.js)
import {windowCoversMonitor} from './build/hyprland/hyprland/ipc.js';

let failed = 0;
const MON = {id: 0, name: 'HDMI-A-1', width: 1920, height: 1080};

function win(over) {
    return Object.assign({
        mapped: true, hidden: false, pseudo: false, monitor: 0,
        floating: false, fullscreen: 0, at: [0, 0], size: [1920, 1080],
        address: '0x1', workspace: {id: 2},
    }, over);
}

function check(name, actual, expected) {
    const ok = actual === expected;
    if (!ok) failed++;
    print(`${ok ? 'PASS' : 'FAIL'}: ${name} (got ${actual}, want ${expected})`);
}

// fullscreen: covers
check('real fullscreen covers', windowCoversMonitor(win({fullscreen: 2}), MON), true);
// maximized client (fs=1, minus waybar strip): covers
check('maximized covers', windowCoversMonitor(win({fullscreen: 1, size: [1920, 1040]}), MON), true);
// single tiled window (dwindle): covers
check('single tiled covers', windowCoversMonitor(win({size: [1920, 1040]}), MON), true);
// two-way split: no cover
check('half split does not cover', windowCoversMonitor(win({size: [950, 1040]}), MON), false);
// THE BUG: small floating window, even with a stale fullscreen flag
check('small floating does not cover', windowCoversMonitor(win({floating: true, at: [560, 270], size: [800, 500]}), MON), false);
check('small floating with stale fs=2 does not cover', windowCoversMonitor(win({floating: true, fullscreen: 2, at: [560, 270], size: [800, 500]}), MON), false);
check('small floating with stale fs=1 does not cover', windowCoversMonitor(win({floating: true, fullscreen: 1, at: [560, 270], size: [800, 500]}), MON), false);
// floating window bigger than the monitor (borders stick out): covers
check('oversized floating covers', windowCoversMonitor(win({floating: true, at: [-12, -12], size: [1930, 1050]}), MON), true);
// real fullscreen flag + covering geometry: covered (unchanged behavior)
check('fullscreen flag + geometry covers', windowCoversMonitor(win({floating: true, fullscreen: 2, at: [0, 0], size: [1920, 1080]}), MON), true);
// other monitor / hidden / unmapped
check('window on other monitor', windowCoversMonitor(win({monitor: 1}), MON), false);
check('hidden window', windowCoversMonitor(win({hidden: true}), MON), false);
check('unmapped window', windowCoversMonitor(win({mapped: false}), MON), false);
// floating window covering only 80%: does not cover
check('80% floating does not cover', windowCoversMonitor(win({floating: true, at: [0, 216], size: [1920, 864]}), MON), false);

if (failed) {
    print(`\n${failed} test(s) FAILED`);
    throw new Error('windowCoversMonitor self-check failed');
}
print('\nall windowCoversMonitor checks passed');
