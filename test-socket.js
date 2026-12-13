import Gio from 'gi://Gio';

const socket = Gio.Socket.new(Gio.SocketFamily.UNIX, Gio.SocketType.STREAM, Gio.SocketProtocol.DEFAULT);
print('Prototype methods:');
for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(socket))) {
    if (typeof socket[key] === 'function') {
        print('  ', key);
    }
}