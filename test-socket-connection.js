import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

print('SocketConnection:', typeof Gio.SocketConnection);
print('SocketConnection.new:', typeof Gio.SocketConnection.new);

// Try to create a SocketConnection using new
const socket = Gio.Socket.new(Gio.SocketFamily.UNIX, Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT);
const address = Gio.UnixSocketAddress.new('/tmp/test-sc.sock');
socket.bind(address, true);
socket.listen();

try {
    GLib.unlink('/tmp/test-sc.sock');
} catch {}

print('Listening...');

// Connect using a timeout
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
    const clientSocket = Gio.Socket.new(Gio.SocketFamily.UNIX, Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT);
    const clientAddress = Gio.UnixSocketAddress.new('/tmp/test-sc.sock');
    clientSocket.connect(clientAddress, null);
    // Try to create SocketConnection using new
    try {
        const conn = new Gio.SocketConnection(clientSocket);
        print('Created SocketConnection via new:', conn);
    } catch (e) {
        print('Error creating via new:', e);
    }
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
        
        // Try to create SocketConnection using new
        try {
            const socketConn = new Gio.SocketConnection(conn);
            print('Created SocketConnection via new:', socketConn);
            if (typeof socketConn.get_input_stream === 'function') {
                print('Has get_input_stream');
            }
        } catch (e) {
            print('Error creating via new:', e);
        }
        
        // Try to create SocketConnection using create
        try {
            const socketConn = (Gio.SocketConnection as any).create(conn);
            print('Created SocketConnection via create:', socketConn);
        } catch (e) {
            print('Error creating via create:', e);
        }
        
        return false; // Stop polling
    }
    return true; // Continue polling
});

print('Waiting...');