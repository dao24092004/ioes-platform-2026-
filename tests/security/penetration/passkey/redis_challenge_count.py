#!/usr/bin/env python3
"""Đếm số key challenge WebAuthn đang sống trong Redis (raw socket, không cần redis-cli)."""
import socket
import sys
import time


class Redis:
    def __init__(self, host='localhost', port=6379, timeout=3):
        self.host = host
        self.port = port
        self.timeout = timeout

    def _readline(self, sock):
        buf = b''
        while not buf.endswith(b'\r\n'):
            chunk = sock.recv(1)
            if not chunk:
                raise ConnectionError('closed')
            buf += chunk
        return buf[:-2]

    def _read(self, sock, n):
        buf = b''
        while len(buf) < n:
            chunk = sock.recv(n - len(buf))
            if not chunk:
                raise ConnectionError('closed')
            buf += chunk
        return buf

    def _reply(self, sock):
        line = self._readline(sock)
        kind, rest = line[:1], line[1:]
        if kind == b'+':
            return rest.decode()
        if kind == b'-':
            raise RuntimeError(rest.decode())
        if kind == b':':
            return int(rest)
        if kind == b'$':
            n = int(rest)
            if n == -1:
                return None
            data = self._read(sock, n + 2)[:-2]
            return data.decode(errors='replace')
        if kind == b'*':
            n = int(rest)
            if n == -1:
                return None
            return [self._reply(sock) for _ in range(n)]
        raise RuntimeError('unknown reply type: %r' % kind)

    def cmd(self, *args):
        s = socket.create_connection((self.host, self.port), self.timeout)
        try:
            payload = b'*%d\r\n' % len(args)
            for a in args:
                a = str(a).encode()
                payload += b'$%d\r\n%s\r\n' % (len(a), a)
            s.sendall(payload)
            return self._reply(s)
        finally:
            s.close()

    def scan_count(self, pattern):
        """Đếm key khớp pattern bằng SCAN (không chặn Redis như KEYS)."""
        cursor = '0'
        total = 0
        while True:
            reply = self.cmd('SCAN', cursor, 'MATCH', pattern, 'COUNT', '500')
            cursor, keys = reply[0], reply[1]
            total += len(keys)
            if cursor == '0':
                break
        return total

    def scan_keys(self, pattern):
        """Liệt kê key khớp pattern bằng SCAN."""
        cursor = '0'
        out = []
        while True:
            reply = self.cmd('SCAN', cursor, 'MATCH', pattern, 'COUNT', '500')
            cursor, keys = reply[0], reply[1]
            out.extend(keys)
            if cursor == '0':
                break
        return out

    def delete_keys(self, pattern):
        """Xoá mọi key khớp pattern — dùng để reset counter rate limit."""
        keys = self.scan_keys(pattern)
        if keys:
            self.cmd('DEL', *keys)
        return len(keys)


if __name__ == '__main__':
    r = Redis()
    if '--reset-ratelimit' in sys.argv:
        n = r.delete_keys('webauthn:ratelimit:*')
        print(f'reset {n} rate-limit key(s)')
    else:
        print(r.scan_count('webauthn:challenge:*'))
