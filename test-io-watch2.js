import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

print('Testing io_add_watch with different argument orders...');

const socket = Gio.Socket.new(Gio.SocketFamily.UNIX, Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT);
const address = Gio.UnixSocketAddress.new('/tmp/test-io2.sock');
socket.bind(address, true);
socket.listen();

try {
    GLib.unlink('/tmp/test-io2.sock');
} catch {}

print('Listening...');

// Test: io_add_watch with 4 args in different order: channel, condition, user_data, func
print('Test: io_add_watch(channel, condition, user_data, func)');
try {
    const channel = GLib.IOChannel.unix_new(socket.get_fd());
    const sourceId = GLib.io_add_watch(channel, GLib.IOCondition.IN, {}, (ch, condition) => {
        print('IO watch triggered!');
        return true;
    });
    print('Source ID:', sourceId);
} catch (e) {
    print('Error:', e);
}

print('All tests done');