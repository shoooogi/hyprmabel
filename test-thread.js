import GLib from 'gi://GLib';

print('Thread.new:', typeof GLib.Thread.new);

const thread = GLib.Thread.new('test', () => {
    print('Thread running');
    return false;
});

print('Thread created:', thread);