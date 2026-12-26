package com.onmark.support;

import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/** 앱과 DB(또는 Redis) 사이에 두는 중계기. cut()으로 장애를, restore()로 복구를 흉내 낸다. */
public final class Proxy implements AutoCloseable {

    private final String host;
    private final int port;
    private final ServerSocket server;
    private final Set<Socket> sockets = ConcurrentHashMap.newKeySet();
    private volatile boolean down;

    Proxy(String host, int port) throws IOException {
        this.host = host;
        this.port = port;
        this.server = new ServerSocket(0, 1024, InetAddress.getLoopbackAddress());
        Thread.ofVirtual().start(this::accept);
    }

    int port() {
        return server.getLocalPort();
    }

    public void cut() {
        down = true;
        sockets.forEach(Proxy::closeQuietly);
    }

    public void restore() {
        down = false;
    }

    @Override
    public void close() throws IOException {
        cut();
        server.close();
    }

    private void accept() {
        while (!server.isClosed()) {
            try {
                Socket client = server.accept();
                Thread.ofVirtual().start(() -> connect(client));
            } catch (IOException e) {
                return; // close()가 불렸다
            }
        }
    }

    private void connect(Socket client) {
        Socket target = null;
        try {
            sockets.add(client);
            if (down) {
                return;
            }
            target = new Socket(host, port);
            sockets.add(target);
            if (down) { // 붙는 사이에 끊겼다
                return;
            }
            client.setTcpNoDelay(true);
            target.setTcpNoDelay(true);
            Socket to = target;
            Thread back = Thread.ofVirtual().start(() -> copy(to, client));
            copy(client, to);
            back.join();
        } catch (IOException | InterruptedException e) {
            // 끊긴 연결은 아래에서 닫는다
        } finally {
            closeQuietly(client);
            sockets.remove(client);
            if (target != null) {
                closeQuietly(target);
                sockets.remove(target);
            }
        }
    }

    /** 한쪽이 끝나면 둘 다 닫는다. */
    private static void copy(Socket from, Socket to) {
        try {
            from.getInputStream().transferTo(to.getOutputStream());
        } catch (IOException e) {
            // 끊긴 연결
        } finally {
            closeQuietly(from);
            closeQuietly(to);
        }
    }

    private static void closeQuietly(Socket socket) {
        try {
            socket.close();
        } catch (IOException e) {
            // 이미 닫혔다
        }
    }
}
