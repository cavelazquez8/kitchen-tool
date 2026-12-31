"""Run with: python3 -m unittest discover gate"""
import http.client
import json
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import mise_gate

SITE, ME = 'https://me.example', 'me@example.com'


class FakeAi(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.0'
    seen = []

    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps({'data': [{'id': 'local-model'}]}).encode())

    def do_POST(self):
        body = self.rfile.read(int(self.headers['Content-Length']))
        self.seen.append((self.path, dict(self.headers), body))
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()
        self.wfile.write(b'data: one\n\n')
        self.wfile.flush()
        time.sleep(0.4)
        self.wfile.write(b'data: two\n\n')


class GateTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ai = ThreadingHTTPServer(('127.0.0.1', 0), FakeAi)
        settings = mise_gate.Settings({
            'MISE_GATE_LOGIN': ME, 'MISE_GATE_ORIGINS': SITE,
            'MISE_GATE_UPSTREAM': f'http://127.0.0.1:{cls.ai.server_port}'})
        cls.gate = mise_gate.make_server(settings, port=0)
        cls.gate.RequestHandlerClass.log_message = lambda *args: None
        for server in (cls.ai, cls.gate):
            threading.Thread(target=server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        for server in (cls.gate, cls.ai):
            server.shutdown()
            server.server_close()

    def setUp(self):
        FakeAi.seen.clear()

    def send(self, method='POST', path='/chat', body='{}', origin=SITE, login=ME, extra=()):
        connection = http.client.HTTPConnection('127.0.0.1', self.gate.server_port, timeout=5)
        self.addCleanup(connection.close)
        connection.putrequest(method, path)
        headers = [('Origin', origin), ('Tailscale-User-Login', login), *extra]
        if method == 'POST':
            names = [name for name, _ in extra]
            headers += [(k, v) for k, v in (('Content-Type', 'application/json'), ('Content-Length', str(len(body)))) if k not in names]
        for name, value in headers:
            if value is not None:
                connection.putheader(name, value)
        connection.endheaders()
        if method == 'POST':
            connection.send(body.encode())
        return connection.getresponse()

    def test_streams_an_answer_to_me_from_my_site(self):
        started = time.monotonic()
        answer = self.send(body='{"messages":[]}')
        self.assertEqual(answer.status, 200)
        self.assertIn(b'one', answer.read1(100))
        self.assertLess(time.monotonic() - started, 0.35, 'the first words must not wait for the last')
        self.assertIn(b'two', answer.read())
        self.assertEqual(answer.headers.get_all('Access-Control-Allow-Origin'), [SITE])
        path, headers, body = FakeAi.seen[0]
        self.assertEqual(path, '/v1/chat/completions')
        self.assertEqual(json.loads(body), {'messages': [], 'model': 'local-model'})
        self.assertNotIn(ME, str(headers))

    def test_names_a_model_only_when_none_was_asked_for(self):
        for body in ('{"model":"other"}', 'not json', '[]'):
            self.send(body=body).read()
            self.assertEqual(FakeAi.seen.pop()[2], body.encode())

    def test_refuses_everyone_else(self):
        refused = {
            'another person': {'login': 'other@example.com'},
            'nobody (public Funnel traffic)': {'login': None},
            'a forged second login': {'extra': [('Tailscale-User-Login', ME)]},
            'another site': {'origin': 'https://evil.example'},
            'a lookalike site': {'origin': SITE + '.evil.example'},
            'plain http': {'origin': SITE.replace('https', 'http')},
            'a sandboxed page': {'origin': 'null'},
            'no site': {'origin': None},
        }
        for name, change in refused.items():
            for method, path in (('POST', '/chat'), ('GET', '/health'), ('OPTIONS', '/chat')):
                with self.subTest(name, method=method):
                    answer = self.send(method, path, **change)
                    self.assertEqual(answer.status, 403)
                    self.assertNotEqual(answer.headers.get('Access-Control-Allow-Origin'), '*')
        self.assertEqual(FakeAi.seen, [])

    def test_exposes_nothing_but_chat_and_health(self):
        for path in ('/v1/chat/completions', '/metrics', '/chat/../metrics', '/chat?x=1'):
            self.assertEqual(self.send(path=path).status, 404)
        self.assertEqual(self.send('GET', '/v1/models').status, 404)
        self.assertEqual(FakeAi.seen, [])

    def test_limits_what_can_be_sent(self):
        self.assertEqual(self.send(extra=[('Content-Length', str(mise_gate.MAX_BODY + 1))]).status, 413)
        self.assertEqual(self.send(extra=[('Content-Length', '-1')]).status, 411)
        self.assertEqual(self.send(extra=[('Transfer-Encoding', 'chunked')]).status, 411)
        self.assertEqual(self.send(extra=[('Content-Type', 'text/plain')]).status, 415)
        self.assertEqual(FakeAi.seen, [])

    def test_health_and_preflight(self):
        self.assertEqual(json.loads(self.send('GET', '/health').read()), {'ready': True, 'model': 'local-model'})
        answer = self.send('OPTIONS', extra=[('Access-Control-Request-Private-Network', 'true')])
        self.assertEqual(answer.status, 204)
        self.assertEqual(answer.headers['Access-Control-Allow-Private-Network'], 'true')

    def test_says_so_when_the_ai_is_off(self):
        settings = mise_gate.Settings({
            'MISE_GATE_LOGIN': ME, 'MISE_GATE_ORIGINS': SITE, 'MISE_GATE_UPSTREAM': 'http://127.0.0.1:1'})
        handler, working = self.gate.RequestHandlerClass, self.gate.RequestHandlerClass.settings
        handler.settings = settings
        self.addCleanup(setattr, handler, 'settings', working)
        self.assertEqual(json.loads(self.send('GET', '/health').read())['ready'], False)
        self.assertEqual(self.send().status, 502)

    def test_will_not_start_half_configured(self):
        good = {'MISE_GATE_LOGIN': ME, 'MISE_GATE_ORIGINS': SITE, 'MISE_GATE_UPSTREAM': 'http://127.0.0.1:1'}
        for change in ({'MISE_GATE_LOGIN': ''}, {'MISE_GATE_ORIGINS': ''}, {'MISE_GATE_ORIGINS': '*'},
                       {'MISE_GATE_ORIGINS': SITE + '/'}, {'MISE_GATE_UPSTREAM': ''}):
            with self.subTest(change), self.assertRaises(SystemExit):
                mise_gate.Settings(good | change)


if __name__ == '__main__':
    unittest.main()
