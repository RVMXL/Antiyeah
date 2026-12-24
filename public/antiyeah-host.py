#!/usr/bin/env python3
"""Antiyeah LAN host helper.

Serves the game page on your computer and relays WebSocket frames between
the players inside a LAN / Radmin VPN network — a dumb message pump, no
game logic. Pure standard library, Python 3.8+.

Usage:
  python antiyeah-host.py [--port 8765] [--dir FOLDER_WITH_GAME_FILES]

Then open the printed link in a browser on this computer, press
"Host a LAN game"; other players open the same link and press
"Join the host game".
"""

import argparse
import base64
import hashlib
import json
import os
import socket
import struct
import sys
import threading

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
MARKER = b"antiyeah-lan"


class Conn:
    def __init__(self, sock, addr):
        self.sock = sock
        self.addr = addr
        self.id = os.urandom(6).hex()
        self.role = None
        self.alive = True

    def send_frame(self, payload: bytes, opcode: int = 0x1):
        header = bytes([0x80 | opcode])
        n = len(payload)
        if n < 126:
            header += bytes([n])
        elif n < 65536:
            header += bytes([126]) + struct.pack(">H", n)
        else:
            header += bytes([127]) + struct.pack(">Q", n)
        try:
            self.sock.sendall(header + payload)
        except OSError:
            self.alive = False

    def send_json(self, obj):
        self.send_frame(json.dumps(obj).encode())


class Hub:
    def __init__(self):
        self.conns = []
        self.lock = threading.Lock()

    def add(self, conn: Conn):
        with self.lock:
            self.conns.append(conn)

    def remove(self, conn: Conn):
        with self.lock:
            if conn in self.conns:
                self.conns.remove(conn)
        conn.alive = False
        self.broadcast_system()

    def host(self):
        for c in self.conns:
            if c.role == "host":
                return c
        return None

    def ids(self):
        return [c.id for c in self.conns]

    def broadcast_system(self, extra=None):
        host = self.host()
        frame = {"sys": "roster", "ids": self.ids(), "host": host.id if host else ""}
        if extra:
            frame.update(extra)
        data = json.dumps(frame).encode()
        with self.lock:
            for c in list(self.conns):
                c.send_frame(data)

    def route(self, sender: Conn, raw: bytes):
        try:
            frame = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return
        if isinstance(frame, dict) and "role" in frame and sender.role is None:
            role = frame["role"]
            if role == "host" and self.host() is not None:
                sender.send_json({"sys": "error", "why": "host-exists"})
                sender.send_frame(b"", 0x8)
                sender.alive = False
                return
            sender.role = "host" if role == "host" else "join"
            for c in list(self.conns):
                c.send_json({"sys": "host-info", "host": self.host().id if self.host() else ""})
            self.broadcast_system()
            return
        to = frame.get("to") if isinstance(frame, dict) else None
        out = {"from": sender.id, "msg": frame.get("msg") if isinstance(frame, dict) else None}
        payload = json.dumps(out).encode()
        with self.lock:
            targets = list(self.conns)
        if sender.role == "join":
            host = self.host()
            if host is None:
                return
            if to is None or to == host.id:
                host.send_frame(payload)
                return
        # host messages (and addressed joins): explicit target or broadcast
        if sender.role == "host" and to is None:
            for c in targets:
                if c is not sender:
                    c.send_frame(payload)
            return
        if to:
            for c in targets:
                if c.id == to and c is not sender:
                    c.send_frame(payload)
            return
        # unmatched: broadcast to everyone else
        for c in targets:
            if c is not sender:
                c.send_frame(payload)


def read_frame(sock):
    """Returns (opcode, payload bytes) or None on close."""
    header = recv_exact(sock, 2)
    if header is None:
        return None
    opcode = header[0] & 0x0F
    masked = (header[1] & 0x80) != 0
    length = header[1] & 0x7F
    if length == 126:
        ext = recv_exact(sock, 2)
        if ext is None:
            return None
        length = struct.unpack(">H", ext)[0]
    elif length == 127:
        ext = recv_exact(sock, 8)
        if ext is None:
            return None
        length = struct.unpack(">Q", ext)[0]
    if length > 8 * 1024 * 1024:
        return None
    mask = recv_exact(sock, 4) if masked else None
    if masked and mask is None:
        return None
    payload = recv_exact(sock, length) if length else b""
    if payload is None:
        return None
    if masked:
        payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
    return opcode, payload


def recv_exact(sock, n):
    buf = b""
    while len(buf) < n:
        try:
            chunk = sock.recv(n - len(buf))
        except OSError:
            return None
        if not chunk:
            return None
        buf += chunk
    return buf


def ws_client_thread(conn: Conn, hub: Hub):
    hub.add(conn)
    host = hub.host()
    conn.send_json({"sys": "welcome", "id": conn.id, "host": host.id if host else ""})
    hub.broadcast_system()
    try:
        while conn.alive:
            frame = read_frame(conn.sock)
            if frame is None:
                break
            opcode, payload = frame
            if opcode == 0x8:  # close
                break
            if opcode == 0x9:  # ping → pong
                conn.send_frame(payload, 0xA)
                continue
            if opcode == 0xA:  # pong
                continue
            if opcode == 0x1:
                hub.route(conn, payload)
    finally:
        try:
            conn.sock.close()
        except OSError:
            pass
        hub.remove(conn)


class Handler:
    """Minimal HTTP + WebSocket upgrade handler, one thread per connection."""

    def __init__(self, conn, addr, hub, docroot, relay_dir):
        self.conn = conn
        self.addr = addr
        self.hub = hub
        self.docroot = docroot
        self.relay_dir = relay_dir

    def run(self):
        try:
            request = b""
            while b"\r\n\r\n" not in request and len(request) < 65536:
                chunk = self.conn.recv(4096)
                if not chunk:
                    return
                request += chunk
            head = request.split(b"\r\n\r\n", 1)[0].decode("latin-1", errors="replace")
            lines = head.split("\r\n")
            method, path, _ = (lines[0].split(" ", 2) + ["", "", ""])[:3]
            headers = {}
            for line in lines[1:]:
                if ":" in line:
                    k, v = line.split(":", 1)
                    headers[k.strip().lower()] = v.strip()
            if method != "GET":
                self.conn.sendall(b"HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n")
                return
            path = path.split("?", 1)[0]
            if path == "/ws" and "websocket" in headers.get("upgrade", "").lower():
                key = headers.get("sec-websocket-key", "")
                accept = base64.b64encode(hashlib.sha1((key + GUID).encode()).digest()).decode()
                self.conn.sendall(
                    (
                        "HTTP/1.1 101 Switching Protocols\r\n"
                        "Upgrade: websocket\r\nConnection: Upgrade\r\n"
                        f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
                    ).encode()
                )
                ws = Conn(self.conn, self.addr)
                ws_client_thread(ws, self.hub)
                return
            if path == "/antiyeah-lan-marker.txt":
                self.conn.sendall(
                    b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: "
                    + str(len(MARKER)).encode()
                    + b"\r\nConnection: close\r\n\r\n" + MARKER
                )
                return
            self.serve_file(path)
        except OSError:
            pass
        finally:
            try:
                self.conn.close()
            except OSError:
                pass

    def serve_file(self, path):
        if self.relay_dir:
            rel = path.lstrip("/") or "index.html"
            full = os.path.normpath(os.path.join(self.relay_dir, rel))
            if not full.startswith(os.path.abspath(self.relay_dir)) or not os.path.isfile(full):
                self.conn.sendall(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                return
            ctype = "text/html" if full.endswith(".html") else "application/javascript" if full.endswith(".js") else "text/css" if full.endswith(".css") else "application/octet-stream"
            data = open(full, "rb").read()
            self.conn.sendall(
                b"HTTP/1.1 200 OK\r\nContent-Type: " + ctype.encode() + b"\r\nContent-Length: " + str(len(data)).encode() + b"\r\nConnection: close\r\n\r\n" + data
            )
            return
        if path in ("/", "/index.html") and os.path.isfile(os.path.join(self.docroot, "antiyeah-lan.html")):
            data = open(os.path.join(self.docroot, "antiyeah-lan.html"), "rb").read()
            self.conn.sendall(
                b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: " + str(len(data)).encode() + b"\r\nConnection: close\r\n\r\n" + data
            )
            return
        self.conn.sendall(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")


def local_ips():
    names = set()
    try:
        host = socket.gethostname()
        for info in socket.getaddrinfo(host, None, socket.AF_INET):
            names.add(info[4][0])
    except OSError:
        pass
    for ip in ("26.0.0.1", "10.0.0.1", "192.168.0.1"):
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.settimeout(0)
            s.connect((ip, 1))
            names.add(s.getsockname()[0])
            s.close()
        except OSError:
            continue
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 1))
        names.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    return sorted(n for n in names if n and not n.startswith("127."))


def serve_loop(server_sock, hub, docroot, relay_dir):
    while True:
        try:
            sock, addr = server_sock.accept()
        except OSError:
            return
        threading.Thread(
            target=Handler(sock, addr, hub, docroot, relay_dir).run, daemon=True
        ).start()


def main():
    ap = argparse.ArgumentParser(description="Antiyeah LAN host helper")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--dir", dest="game_dir", default=None, help="folder with built game files (index.html); by default antiyeah-lan.html next to this script is used")
    args = ap.parse_args()

    docroot = os.path.dirname(os.path.abspath(__file__))
    relay_dir = os.path.abspath(args.game_dir) if args.game_dir else None
    hub = Hub()
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind(("0.0.0.0", args.port))
    server.listen(16)
    threading.Thread(target=serve_loop, args=(server, hub, docroot, relay_dir), daemon=True).start()

    print("Antiyeah LAN host is running.")
    print("Open ONE of these links in the browser on THIS computer, press 'Host a LAN game':")
    for ip in local_ips():
        print(f"  http://{ip}:{args.port}")
    print("Other players open the same link and press 'Join the host game'.")
    print("Ctrl+C to stop.")
    try:
        while True:
            import time

            time.sleep(3600)
        # keep alive
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
