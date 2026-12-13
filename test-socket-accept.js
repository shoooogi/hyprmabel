import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const socket = Gio.Socket.new(Gio.SocketFamily.UNIX, Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT);
const address = Gio.UnixSocketAddress.new('/tmp/test-accept.sock');
socket.bind(address, true);
socket.listen();

try {
    GLib.unlink('/tmp/test-accept.sock');
} catch {}

print('Listening...');

// Connect using a timeout
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
    const clientSocket = Gio.Socket.new(Gio.SocketFamily.UNIX, Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT);
    const clientAddress = Gio.UnixSocketAddress.new('/tmp/test-accept.sock');
    clientSocket.connect(clientAddress, null);
    const conn = Gio.SocketConnection.create(clientSocket);
    conn.get_output_stream().write_bytes(GLib.Bytes.new("hello"), null);
    return false;
});

// Accept a connection - use blocking accept with timeout
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
    print('Trying to accept...');
    const conn = socket.accept(null);
    if (conn) {
        print('Accepted:', conn);
        print('Type:', typeof conn);
        print('Constructor:', conn?.constructor?.name);
        
        if (conn && typeof conn.get_input_stream === 'function') {
            print('Has get_input_stream');
        } else {
            print('Does NOT have get_input_stream');
        }
        
        // Try to create a SocketConnection from it
        try {
            const socketConn = Gio.SocketConnection.create(socket, null);
            print('SocketConnection:', socketConn);
            if (typeof socketConn.get_input_stream === 'function') {
                print('SocketConnection has get_input_stream');
            }
        } catch (e) {
            print('Error creating SocketConnection:', e);
        }
        return false; // Stop polling
    }
    return true; // Continue polling
});

print('Waiting...');