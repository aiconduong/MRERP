"""Send one WhatsApp template through Meta's Cloud API to prove the channel works (OD-30 trial).

Reads MRERP_WHATSAPP_TOKEN and MRERP_WHATSAPP_PHONE_NUMBER_ID from the environment; never prints the token.
Example: python manage.py send_test_whatsapp --to 0912345678
"""
from django.core.management.base import BaseCommand, CommandError

from approval_domain.channels import WhatsAppError, send_template


class Command(BaseCommand):
    help = "Gửi thử một tin mẫu WhatsApp (mặc định hello_world của Meta) tới một số đã đăng ký."

    def add_arguments(self, parser):
        parser.add_argument("--to", required=True, help="Số nhận, ví dụ 0912345678 hoặc 84912345678")
        parser.add_argument("--template", default="hello_world")
        parser.add_argument("--language", default="en_US")
        parser.add_argument("--param", action="append", default=[], help="Biến của mẫu tin, theo thứ tự {{1}}, {{2}}…")

    def handle(self, *args, **options):
        try:
            message_id = send_template(options["to"], options["template"], options["language"], options["param"])
        except WhatsAppError as exc:
            raise CommandError(str(exc)) from None
        self.stdout.write(self.style.SUCCESS(f"Đã gửi. Mã tin của Meta: {message_id}"))
