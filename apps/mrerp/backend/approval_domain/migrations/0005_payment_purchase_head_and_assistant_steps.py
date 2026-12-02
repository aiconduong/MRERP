# ADR-0104: Đề nghị thanh toán gains "Trưởng bộ phận mua" (after the Leader) and "Trợ lý" (before the CEO).
# Old steps 0 leader, 1 payment_acc, 2 general_acc, 3 chief, 4 ceo, 5 cashier, 6 lock move to their new places;
# a request already past a new step does not go back to it.

from django.db import migrations, models

OLD_TO_NEW = {0: 0, 1: 2, 2: 3, 3: 4, 4: 6, 5: 7, 6: 8}


def renumber(apps, schema_editor):
    Request = apps.get_model("approval_domain", "OfficialRequest")
    Decision = apps.get_model("approval_domain", "RequestDecision")
    for request in Request.objects.filter(kind="payment"):
        request.current_step = OLD_TO_NEW[request.current_step]
        request.furthest_step = OLD_TO_NEW[request.furthest_step]
        if request.rejected_step is not None:
            request.rejected_step = OLD_TO_NEW[request.rejected_step]
        request.save(update_fields=["current_step", "furthest_step", "rejected_step"])
    # Highest step first, so a moved row never meets one still waiting to move (one decision per person per step).
    for decision in Decision.objects.filter(request__kind="payment").order_by("-step"):
        decision.step = OLD_TO_NEW[decision.step]
        decision.save(update_fields=["step"])


class Migration(migrations.Migration):

    dependencies = [
        ('approval_domain', '0004_purchase_and_payment_flows'),
        ('people_domain', '0014_team_ads_unit_split'),
    ]

    operations = [
        migrations.RemoveConstraint(
            model_name='officialrequest',
            name='official_request_step_range_v2',
        ),
        migrations.AddConstraint(
            model_name='officialrequest',
            constraint=models.CheckConstraint(condition=models.Q(('current_step__lte', 8), ('furthest_step__lte', 8)), name='official_request_step_range_v3'),
        ),
        migrations.RunPython(renumber, migrations.RunPython.noop),
    ]
