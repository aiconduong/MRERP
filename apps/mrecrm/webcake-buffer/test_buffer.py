"""ADR-0103: the Webcake buffer passes requests through, holds them while crm-backend is down, then delivers them."""
import http.client
import json
import socket
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import buffer


class FakeBackend(BaseHTTPRequestHandler):
    received = []
    status = 202

    def log_message(self, *args):
        pass

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        FakeBackend.received.append((self.headers.get("Authorization"), body))
        self.send_response(FakeBackend.status)
        self.send_header("Content-Length", "2")
        self.end_headers()
        self.wfile.write(b"{}")


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class BufferTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        buffer.SPOOL = Path(self.tmp.name)
        self.rejected = tempfile.TemporaryDirectory()
        buffer.REJECTED = Path(self.rejected.name)
        buffer.UPSTREAM_HOST = "127.0.0.1"
        buffer.UPSTREAM_PORT = free_port()
        buffer.TIMEOUT = 2
        FakeBackend.received, FakeBackend.status = [], 202
        self.backend = None
        self.front = ThreadingHTTPServer(("127.0.0.1", 0), buffer.Handler)
        threading.Thread(target=self.front.serve_forever, daemon=True).start()

    def tearDown(self):
        self.front.shutdown()
        self.stop_backend()
        self.tmp.cleanup()
        self.rejected.cleanup()

    def start_backend(self):
        self.backend = ThreadingHTTPServer(("127.0.0.1", buffer.UPSTREAM_PORT), FakeBackend)
        threading.Thread(target=self.backend.serve_forever, daemon=True).start()

    def stop_backend(self):
        if self.backend:
            self.backend.shutdown()
            self.backend.server_close()
            self.backend = None

    def post(self, body=b'{"display_id":1}', path=buffer.PATH):
        conn = http.client.HTTPConnection("127.0.0.1", self.front.server_address[1], timeout=5)
        conn.request("POST", path, body=body, headers={"Authorization": "Bearer t", "Content-Type": "application/json", "X-Request-ID": "abc"})
        r = conn.getresponse()
        return r.status, r.read()

    def test_passes_through_when_backend_is_up(self):
        self.start_backend()
        self.assertEqual(self.post()[0], 202)
        self.assertEqual(FakeBackend.received, [("Bearer t", b'{"display_id":1}')])
        self.assertEqual(buffer.pending(), 0)

    def test_client_errors_are_returned_not_held(self):
        self.start_backend()
        FakeBackend.status = 401
        self.assertEqual(self.post()[0], 401)
        self.assertEqual(buffer.pending(), 0)

    def test_holds_while_backend_is_down_then_delivers_in_order(self):
        status, body = self.post(b'{"display_id":1}')
        self.assertEqual((status, json.loads(body)), (202, {"queued": True}))
        self.post(b'{"display_id":2}')
        self.assertEqual(buffer.pending(), 2)
        files = list(Path(self.tmp.name).glob("*.json"))
        self.assertTrue(all((f.stat().st_mode & 0o777) in (0o600, 0o666) for f in files))  # 0600 on Linux
        self.assertEqual(buffer.drain_once(), 0)  # still down: nothing lost
        self.assertEqual(buffer.pending(), 2)
        self.start_backend()
        # While older requests wait, a new one queues behind them.
        self.post(b'{"display_id":3}')
        self.assertEqual(buffer.drain_once(), 3)
        self.assertEqual([b for _, b in FakeBackend.received], [b'{"display_id":1}', b'{"display_id":2}', b'{"display_id":3}'])
        self.assertTrue(all(a == "Bearer t" for a, _ in FakeBackend.received))
        self.assertEqual(buffer.pending(), 0)

    def test_backend_5xx_is_held(self):
        self.start_backend()
        FakeBackend.status = 502
        self.assertEqual(self.post()[0], 202)
        self.assertEqual(buffer.pending(), 1)
        FakeBackend.status = 202
        self.assertEqual(buffer.drain_once(), 1)

    def test_other_paths_and_large_bodies_refused(self):
        self.assertEqual(self.post(path="/other/")[0], 404)
        self.assertEqual(self.post(body=b"x" * (buffer.MAX_BODY + 1))[0], 413)
        self.assertEqual(buffer.pending(), 0)

    def order(self, pad=0):
        return json.dumps({"page_id": "11111111-2222-3333-4444-555555555555", "display_id": 55001,
                           "inserted_at": "2026-11-22T06:01:58", "full_name": "Khach Hang",
                           "phone_number": "639190006108", "partner_service_results": ["x" * pad]}).encode()

    def test_large_order_is_logged_without_customer_data(self):
        with self.assertLogs("webcake-buffer", "WARNING") as logs:
            self.assertEqual(self.post(body=self.order(pad=20000))[0], 413)
        line = "\n".join(logs.output)
        self.assertIn("rejected status=413 reason=too_large", line)
        self.assertIn("page_id=11111111-2222-3333-4444-555555555555", line)
        self.assertIn("display_id=55001", line)
        self.assertIn("inserted_at=2026-11-22T06:01:58", line)
        self.assertRegex(line, r"size=2\d{4}")
        self.assertNotIn("639190006108", line)
        self.assertNotIn("Khach", line)
        files = list(Path(self.rejected.name).glob("*.json"))
        self.assertEqual(len(files), 1)
        kept = json.loads(files[0].read_text())
        self.assertEqual((kept["reason"], kept["status"], kept["size"]), ("too_large", 413, len(self.order(pad=20000))))
        self.assertEqual(kept["order"]["display_id"], "55001")
        self.assertNotIn("639190006108", files[0].read_text())
        self.assertNotIn("Khach", files[0].read_text())

    def test_backend_refusal_is_logged_with_order_identity(self):
        self.start_backend()
        FakeBackend.status = 401
        with self.assertLogs("webcake-buffer", "WARNING") as logs:
            self.assertEqual(self.post(body=self.order())[0], 401)
        line = "\n".join(logs.output)
        self.assertIn("rejected status=401 reason=backend", line)
        self.assertEqual(list(Path(self.rejected.name).glob("*.json")), [])  # crm-backend logs its own refusals
        self.assertIn("display_id=55001", line)
        self.assertNotIn("639190006108", line)

    def test_unreadable_body_is_logged(self):
        with self.assertLogs("webcake-buffer", "WARNING") as logs:
            self.post(path="/other/")
        self.assertIn("rejected status=404 reason=wrong_path", "\n".join(logs.output))


if __name__ == "__main__":
    unittest.main()
