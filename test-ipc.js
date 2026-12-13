import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const loop = GLib.MainLoop.new(null, false);

const proc = Gio.Subprocess.new(['/usr/bin/hyprctl', '-j', 'monitors'], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);

print('Subprocess created, pid:', proc.get_identifier());

proc.wait_async(null, (_p, res) => {
    print('Wait callback called');
    try {
        proc.wait_finish(res);
        print('Wait finished, exit status:', proc.get_exit_status());
        loop.quit();
    } catch (e) {
        print('Wait error:', e);
        loop.quit();
    }
});

print('After wait_async, running main loop...');
loop.run();
print('Main loop exited');