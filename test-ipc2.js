import Gio from 'gi://Gio';

try {
    const proc = Gio.Subprocess.new(['/usr/bin/hyprctl', '-j', 'monitors'], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE, null);
    print('proc:', proc);
    print('pid:', proc.get_identifier());
} catch (e) {
    print('Error:', e);
}