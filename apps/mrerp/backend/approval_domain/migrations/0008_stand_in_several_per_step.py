from django.db import migrations, models


class Migration(migrations.Migration):
    """User 01/12/2026: the creator of a Đề nghị thanh toán picks the people of each position (several Trợ lý or
    Thủ quỹ), so one step of one request may hold several picked people."""

    dependencies = [("approval_domain", "0007_payment_without_purchase")]

    operations = [
        migrations.RemoveConstraint(model_name="requeststandin", name="approval_stand_in_one_per_step"),
        migrations.AddConstraint(
            model_name="requeststandin",
            constraint=models.UniqueConstraint(fields=("request", "key", "employee"), name="approval_stand_in_one_per_person_step"),
        ),
    ]
