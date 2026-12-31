#!/usr/bin/env python3
"""Lets one person's Mise use a local AI server, and nobody else.

The AI server has no password and answers any website. This sits in front of it on
127.0.0.1, behind `tailscale serve`, and passes a request on only when:
  * Tailscale says it comes from the configured login (Serve sets this header itself and
    removes any copy a caller sends; public Funnel traffic never has it), and
  * the browser says it comes from the configured site.
It exposes two addresses, keeps nothing, and never logs what was said.

Settings (environment): MISE_GATE_LOGIN, MISE_GATE_ORIGINS (space separated),
MISE_GATE_UPSTREAM, MISE_GATE_PORT.
"""
import http.client
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

MAX_BODY = 24 * 1024 * 1024  # a few phone photos
MAX_BUSY = 4
UPSTREAM_TIMEOUT = 300


class Settings:
    def __init__(self, env):
        self.login = env.get('MISE_GATE_LOGIN', '').strip().lower()
        self.origins = frozenset(env.get('MISE_GATE_ORIGINS', '').split())
        upstream = urlsplit(env.get('MISE_GATE_UPSTREAM', ''))
        self.port = int(env.get('MISE_GATE_PORT', '8090'))
        if not self.login or not self.origins or upstream.scheme != 'http' or not upstream.hostname:
            raise SystemExit('Set MISE_GATE_LOGIN, MISE_GATE_ORIGINS and MISE_GATE_UPSTREAM (http://host:port).')
        for origin in self.origins:
            parts = urlsplit(origin)
            if not parts.hostname or origin != f'{parts.scheme}://{parts.netloc}' or '*' in origin:
                raise SystemExit(f'Not an exact site address: {origin}')
        self.upstream = (upstream.hostname, upstream.port or 80)


class Gate(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    server_version = 'mise-gate'
    sys_version = ''
    timeout = 60  # a stalled phone connection cannot hold a slot forever
    settings: Settings
    slots: threading.BoundedSemaphore

    def log_message(self, format, *args):  # noqa: A002 - signature set by the base class
        sys.stderr.write(f'{self.command} {urlsplit(self.path).path} {args[1] if len(args) > 1 else ""}\n')

    def only(self, name):
        """The header's value when it was sent exactly once."""
        values = self.headers.get_all(name) or []
        return values[0].strip() if len(values) == 1 else None

    def common_headers(self, origin):
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Vary', 'Origin')
        if origin:
            self.send_header('Access-Control-Allow-Origin', origin)
        self.send_header('Connection', 'close')
        self.close_connection = True

    def reply(self, status, value, origin=None):
        body = json.dumps(value).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.common_headers(origin)
        self.end_headers()
        self.wfile.write(body)

    def admitted(self):
        """The caller's site, or None after refusing them."""
        origin = self.only('Origin')
        login = self.only('Tailscale-User-Login')
        if origin not in self.settings.origins:
            self.reply(403, {'error': 'site'})
            return None
        if login is None or login.lower() != self.settings.login:
            self.reply(403, {'error': 'person'}, origin)
            return None
        return origin

    def do_OPTIONS(self):
        origin = self.admitted()
        if origin is None:
            return
        self.send_response(204)
        self.send_header('Access-Control-Allow-Methods', 'GET, POST')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Max-Age', '600')
        if self.only('Access-Control-Request-Private-Network') == 'true':
            self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.common_headers(origin)
        self.end_headers()

    def do_GET(self):
        origin = self.admitted()
        if origin is None:
            return
        if self.path != '/health':
            self.reply(404, {'error': 'not_found'}, origin)
            return
        model = self.first_model()
        self.reply(200, {'ready': model is not None, 'model': model}, origin)

    def first_model(self):
        connection = http.client.HTTPConnection(*self.settings.upstream, timeout=5)
        try:
            connection.request('GET', '/v1/models')
            answer = connection.getresponse()
            models = json.loads(answer.read(262144))['data'] if answer.status == 200 else []
            return models[0]['id'] if models else None
        except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError):
            return None
        finally:
            connection.close()

    def with_model(self, body):
        """Servers that can switch models need one named. Mise leaves that to this computer."""
        try:
            request = json.loads(body)
        except ValueError:
            return body
        if not isinstance(request, dict) or request.get('model'):
            return body
        model = self.first_model()
        return json.dumps({**request, 'model': model}).encode() if model else body

    def do_POST(self):
        origin = self.admitted()
        if origin is None:
            return
        if self.path != '/chat':
            self.reply(404, {'error': 'not_found'}, origin)
            return
        length = self.only('Content-Length') or ''
        if self.headers.get('Transfer-Encoding') or not length.isdecimal():
            self.reply(411, {'error': 'length'}, origin)
            return
        if int(length) > MAX_BODY:
            self.reply(413, {'error': 'too_large'}, origin)
            return
        if (self.only('Content-Type') or '').split(';')[0].strip().lower() != 'application/json':
            self.reply(415, {'error': 'type'}, origin)
            return
        if not self.slots.acquire(blocking=False):
            self.reply(429, {'error': 'busy'}, origin)
            return
        try:
            self.forward(self.with_model(self.rfile.read(int(length))), origin)
        finally:
            self.slots.release()

    def forward(self, body, origin):
        connection = http.client.HTTPConnection(*self.settings.upstream, timeout=UPSTREAM_TIMEOUT)
        try:
            try:
                connection.request('POST', '/v1/chat/completions', body, {'Content-Type': 'application/json'})
                answer = connection.getresponse()
            except (OSError, http.client.HTTPException):
                self.reply(502, {'error': 'ai_unavailable'}, origin)
                return
            self.send_response(answer.status)
            self.send_header('Content-Type', answer.headers.get('Content-Type', 'application/json'))
            self.common_headers(origin)
            self.end_headers()
            # Pass each piece on as it arrives. If the phone leaves, the write fails, the
            # connection below closes, and the AI server stops working on the answer.
            while piece := answer.read1(65536):
                self.wfile.write(piece)
                self.wfile.flush()
        except (OSError, http.client.HTTPException):
            pass  # headers are already sent; closing early is how the browser learns of it
        finally:
            connection.close()


def make_server(settings, port=None):
    handler = type('ConfiguredGate', (Gate,), {
        'settings': settings, 'slots': threading.BoundedSemaphore(MAX_BUSY)})
    server = ThreadingHTTPServer(('127.0.0.1', settings.port if port is None else port), handler)
    server.daemon_threads = True
    return server


if __name__ == '__main__':
    make_server(Settings(os.environ)).serve_forever()
