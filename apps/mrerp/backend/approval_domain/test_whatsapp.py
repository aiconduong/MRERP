"""OD-30 trial: Meta Cloud API template sender. No real network call."""
import io
import json
import urllib.error
from unittest import mock

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import SimpleTestCase

from .channels import WhatsAppError, normalize_number, send_template

ENV = {"MRERP_WHATSAPP_TOKEN": "test-token-not-real", "MRERP_WHATSAPP_PHONE_NUMBER_ID": "123456789012345"}


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class WhatsAppTests(SimpleTestCase):
    def test_vietnamese_number_becomes_international(self):
        self.assertEqual(normalize_number("0912 345 678"), "84912345678")
        self.assertEqual(normalize_number("+84 912345678"), "84912345678")
        with self.assertRaises(WhatsAppError):
            normalize_number("123")

    @mock.patch.dict("os.environ", ENV)
    def test_sends_an_approved_template_with_bearer_token(self):
        captured = {}

        def fake_urlopen(request, timeout):
            captured["url"], captured["auth"], captured["body"] = request.full_url, request.headers["Authorization"], json.loads(request.data)
            return FakeResponse(json.dumps({"messages": [{"id": "wamid.TEST"}]}).encode())

        with mock.patch("urllib.request.urlopen", fake_urlopen):
            message_id = send_template("0912345678", "approval_new", "vi", ["YC-0001", "ChatGPT × 3"], "uuid-1")
        self.assertEqual(message_id, "wamid.TEST")
        self.assertTrue(captured["url"].endswith("/123456789012345/messages"))
        self.assertEqual(captured["auth"], "Bearer test-token-not-real")
        self.assertEqual(captured["body"]["to"], "84912345678")
        self.assertEqual(captured["body"]["template"]["components"][0]["parameters"][1]["text"], "ChatGPT × 3")

    @mock.patch.dict("os.environ", ENV)
    def test_meta_error_is_reported_without_the_token(self):
        error = urllib.error.HTTPError("u", 400, "bad", {}, io.BytesIO(b'{"error":{"message":"Recipient not in allowed list"}}'))
        with mock.patch("urllib.request.urlopen", side_effect=error):
            with self.assertRaises(WhatsAppError) as ctx:
                send_template("0912345678", "hello_world", "en_US")
        self.assertIn("allowed list", str(ctx.exception))
        self.assertNotIn("test-token", str(ctx.exception))

    @mock.patch.dict("os.environ", {}, clear=True)
    def test_command_needs_configuration(self):
        with self.assertRaises(CommandError):
            call_command("send_test_whatsapp", "--to", "0912345678")
