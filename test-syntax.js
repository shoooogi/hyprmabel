import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

print('SocketConnection:', typeof Gio.SocketConnection);
print('SocketConnection.new:', typeof Gio.SocketConnection.new);

// Try to create a SocketConnection using new
const socket = Gio.Socket.new(Gio.SocketFamily.UNIX, Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT);
const address = Gio.UnixSocketAddress.new('/tmp/test-sc.sock');
print('Binding to address:', address);
try {
    socket.bind(address, true);
    print('Bind successful');
} catch (e) {
    print('Bind error:', e);
}
socket.listen();
print('Listen successful');

try {
    GLib.unlink('/tmp/test-sc.sock');
} catch {}

print('Listening...');

// Define callback functions first
function connectClient1() {
    print('Timeout 1 fired');
    var clientSocket = Gio.Socket.new(Gio.SocketFamily.UNIX, Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT);
    var clientAddress = Gio.UnixSocketAddress.new('/tmp/test-sc.sock');
    print('Attempting client connect...');
    try {
        var success = clientSocket.connect(clientAddress, null);
        print('Client connected, success:', success);
    } catch (e) {
        print('Client connect error:', e);
    }
    // Try to create SocketConnection using new
    try {
        var conn = new Gio.SocketConnection(clientSocket);
        print('Created SocketConnection via new:', conn);
    } catch (e) {
        print('Error creating via new:', e);
    }
    return false;
}

function connectClient2() {
    print('Timeout 2 fired');
    var clientSocket = Gio.Socket.new(Gio.SocketFamily.UNIX, Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT);
    var clientAddress = Gio.UnixSocketAddress.new('/tmp/test-sc.sock');
    print('Attempting client connect (500ms)...');
    try {
        var success = clientSocket.connect(clientAddress, null);
        print('Client connected (500ms), success:', success);
    } catch (e) {
        print('Client connect error (500ms):', e);
    }
    return false;
}

function connectClient3() {
    print('Timeout 3 fired');
    var clientSocket = Gio.Socket.new(Gio.SocketFamily.UNIX, Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT);
    var clientAddress = Gio.UnixSocketAddress.new('/tmp/test-sc.sock');
    print('Attempting client connect (1000ms)...');
    try {
        var success = clientSocket.connect(clientAddress, null);
        print('Client connected (1000ms), success:', success);
    } catch (e) {
        print('Client connect error (1000ms):', e);
    }
    return false;
}

function connectClient4() {
    print('Timeout 4 fired');
    var clientSocket = Gio.Socket.new(Gio.SocketFamily.UNIX, Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT);
    var clientAddress = Gio.UnixSocketAddress.new('/tmp/test-sc.sock');
    print('Attempting async client connect...');
    try {
        clientSocket.connect_async(clientAddress, null, function(socket, res) {
            try {
                socket.connect_finish(res);
                print('Async client connected');
            } catch (e) {
                print('Async client connect error:', e);
            }
        });
    } catch (e) {
        print('Async client connect error:', e);
    }
    return false;
}

// Connect using a timeout
var id1 = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, function() {
    print('Timeout 1 fired (inline)');
    connectClient1();
    return false;
});
print('Timeout 1 ID:', id1);

// Also try to connect after 500ms
var id2 = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, function() {
    print('Timeout 2 fired (inline)');
    connectClient2();
    return false;
});
print('Timeout 2 ID:', id2);

// Also try to connect using blocking connect with timeout
var id3 = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, function() {
    print('Timeout 3 fired (inline)');
    connectClient3();
    return false;
});
print('Timeout 3 ID:', id3);

// Also try to connect using async connect
var id4 = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2000, function() {
    print('Timeout 4 fired (inline)');
    connectClient4();
    return false;
});
print('Timeout 4 ID:', id4);

// Also add a simple timeout to test if timeouts work
var testId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, function() {
    print('Test timeout fired!');
    return true;
});
print('Test timeout ID:', testId);

// Also try to manually trigger timeouts
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, function() {
    print('Manual timeout 50ms');
    return false;
});

// Accept a connection - use blocking accept with timeout
var accepted = false;
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, function() {
    if (accepted) return false;
    print('Trying to accept...');
    var conn = socket.accept(null);
    if (conn) {
        accepted = true;
        print('Accepted:', conn);
        print('Type:', typeof conn);
        print('Constructor:', conn.constructor.name);
        
        // Try to create SocketConnection using new
        try {
            var socketConn = new Gio.SocketConnection(conn);
            print('Created SocketConnection via new:', socketConn);
            if (typeof socketConn.get_input_stream === 'function') {
                print('Has get_input_stream');
            }
        } catch (e) {
            print('Error creating via new:', e);
        }
        
        // Try to create SocketConnection using create
        try {
            var socketConn = Gio.SocketConnection.create(conn);
            print('Created SocketConnection via create:', socketConn);
        } catch (e) {
            print('Error creating via create:', e);
        }
        
        return false; // Stop polling
    }
    return true; // Continue polling
});

print('Waiting...');
print('Main loop running...');

// Run main loop with a timeout to exit
var exitId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 5000, function() {
    print('Exiting after 5 seconds');
    // Need to get the main loop instance
    var loop = GLib.MainLoop.new(null, false);
    loop.quit();
    return false;
});

// Run main loop
var loop = GLib.MainLoop.new(null, false);
loop.run();
print('Main loop exited');