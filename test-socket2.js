import Gio from 'gi://Gio';

const listener = new Gio.SocketListener();
const address = new Gio.UnixSocketAddress({path: '/tmp/test-socket.sock'});

print('add_address:', typeof listener.add_address);
print('listen:', typeof listener.listen);
print('accept_async:', typeof listener.accept_async);
print('accept_finish:', typeof listener.accept_finish);
print('add_socket:', typeof listener.add_socket);