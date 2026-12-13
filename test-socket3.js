import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const socketPath = '/tmp/test-socket.sock';

try {
    GLib.unlink(socketPath);
} catch {}

const listener = new Gio.SocketListener();

// Create socket manually
const socket = Gio.Socket.new(Gio.SocketFamily.UNIX, Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT);
const address = Gio.UnixSocketAddress.new(socketPath);
socket.bind(address, true);
socket.listen();

listener.add_socket(socket, null);
print('add_socket done');

print('SocketListener ready');