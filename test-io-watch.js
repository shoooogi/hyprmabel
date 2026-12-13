import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

print('Testing io_add_watch...');

const socket = Gio.Socket.new(Gio.SocketFamily.UNIX, Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT);
const address = Gio.UnixSocketAddress.new('/tmp/test-io.sock');
socket.bind(address, true);
socket.listen();

try {
    GLib.unlink('/tmp/test-io.sock');
} catch {}

print('Listening...');

// Test 1: io_add_watch with 3 arguments
print('Test 1: io_add_watch with 3 args');
try {
    const channel = GLib.IOChannel.unix_new(socket.get_fd());
    const sourceId = GLib.io_add_watch(channel, GLib.IOCondition.IN, (ch, condition) => {
        print('IO watch triggered!');
        return true;
    });
    print('Source ID:', sourceId);
} catch (e) {
    print('Error:', e);
}

// Test 2: io_add_watch with 4 arguments (user_data = {})
print('Test 2: io_add_watch with 4 args (user_data = {})');
try {
    const channel = GLib.IOChannel.unix_new(socket.get_fd());
    const sourceId = GLib.io_add_watch(channel, GLib.IOCondition.IN, (ch, condition) => {
        print('IO watch triggered!');
        return true;
    }, {});
    print('Source ID:', sourceId);
} catch (e) {
    print('Error:', e);
}

// Test 3: io_add_watch with 4 arguments (user_data = null)
print('Test 3: io_add_watch with 4 args (user_data = null)');
try {
    const channel = GLib.IOChannel.unix_new(socket.get_fd());
    const sourceId = GLib.io_add_watch(channel, GLib.IOCondition.IN, (ch, condition) => {
        print('IO watch triggered!');
        return true;
    }, null);
    print('Source ID:', sourceId);
} catch (e) {
    print('Error:', e);
}

// Test 4: io_add_watch with 4 arguments (user_data = 0)
print('Test 4: io_add_watch with 4 args (user_data = 0)');
try {
    const channel = GLib.IOChannel.unix_new(socket.get_fd());
    const sourceId = GLib.io_add_watch(channel, GLib.IOCondition.IN, (ch, condition) => {
        print('IO watch triggered!');
        return true;
    }, 0);
    print('Source ID:', sourceId);
} catch (e) {
    print('Error:', e);
}

print('All tests done');