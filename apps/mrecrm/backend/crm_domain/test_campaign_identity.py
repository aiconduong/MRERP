from copy import deepcopy
from uuid import uuid4

from django.test import TestCase

from .campaign_identity import source_references
from .campaign_identity_repair import restore_missing
from .campaigns import recognizable
from .models import Audit, CampaignRecognition, CampaignCoverage, CampaignDay, ReportPublication
from .test_campaigns import CampaignTests


class SourceIdentityTests(TestCase):
    setUp = CampaignTests.setUp
    job = CampaignTests.job
    ready = CampaignTests.ready
    publish = CampaignTests.publish

    def rename(self):
        for employee in self.ctx['employees'] + self.ctx['performance_employees']:
            if employee['uuid'] == self.second:
                employee['code'] = 'MRE016'

    def seed_old_binding(self):
        old = self.ready(names=['LINHTX - sample'])
        self.assertEqual(self.publish(old).status_code, 200)
        self.rename()
        return old

    def test_code_change_and_new_campaign_keep_same_uuid(self):
        self.seed_old_binding()
        new = self.ready(names=['LINHTX - sample', 'LINHTX - new'])
        self.assertEqual(self.publish(new).status_code, 200)
        self.assertEqual(list(CampaignDay.objects.filter(reset=new).values_list('employee_uuid', flat=True)), [__import__('uuid').UUID(self.second)] * 2)
        refs = source_references(self.ctx['performance_employees'])
        self.assertIsNone(recognizable('LINHTX2 - unknown', refs))
        self.assertIsNone(recognizable('Linh - guessed', refs))

    def test_alias_does_not_expose_out_of_scope_or_ambiguous_owner(self):
        self.seed_old_binding()
        refs = self.ctx['performance_employees']
        self.assertIsNone(recognizable('LINHTX - x', source_references([e for e in refs if e['uuid'] != self.second])))
        moved = deepcopy(refs)
        moved[-1]['team_uuid'] = self.other_team
        self.assertIsNone(recognizable('LINHTX - x', source_references(moved)))
        entry = deepcopy(CampaignRecognition.objects.first().history[0])
        entry['employee_uuid'] = str(uuid4())
        CampaignRecognition.objects.create(account_id='other', campaign_id='conflict', history=[entry])
        self.assertIsNone(recognizable('LINHTX - x', source_references(refs)))

    def test_explicit_current_code_wins_over_retired_alias(self):
        self.seed_old_binding()
        refs = deepcopy(self.ctx['performance_employees'])
        refs[0]['code'] = 'LINHTX'
        self.assertEqual(recognizable('LINHTX - x', source_references(refs))['uuid'], self.me)

    def test_repair_is_previewable_immutable_and_idempotent(self):
        old = self.seed_old_binding()
        # Reproduce an old snapshot with missing binding after the ERP code change.
        row = CampaignDay.objects.get(reset=old)
        row.employee_uuid = None; row.team_uuid = None; row.employee_code = ''; row.employee_name = ''
        row.save()
        original = CampaignDay.objects.values().get(pk=row.pk)
        args = (self.team, self.day, self.day, self.ctx['performance_employees'], self.me)
        self.assertEqual(restore_missing(*args)['rows'], 1)
        self.assertEqual(CampaignCoverage.objects.get().reset_id, old.pk)
        self.assertEqual(restore_missing(*args, apply=True)['rows'], 1)
        replacement = CampaignCoverage.objects.get().reset
        self.assertNotEqual(replacement.pk, old.pk)
        self.assertEqual(replacement.fetched_at, old.fetched_at)
        fixed = CampaignDay.objects.get(reset=replacement)
        self.assertEqual(str(fixed.employee_uuid), self.second)
        self.assertEqual(fixed.spend, row.spend)
        self.assertEqual(CampaignDay.objects.values().get(pk=row.pk), original)
        self.assertTrue(Audit.objects.filter(object_uuid=replacement.pk).exists())
        self.assertTrue(ReportPublication.objects.filter(key__contains=str(replacement.pk)).exists())
        self.assertEqual(restore_missing(*args, apply=True)['rows'], 0)

    def test_repair_never_overrides_other_owner_or_cross_team(self):
        old = self.seed_old_binding()
        CampaignDay.objects.filter(reset=old).update(employee_uuid=None, team_uuid=None)
        recognition = CampaignRecognition.objects.get()
        recognition.history.append({**recognition.history[0], 'employee_uuid': self.me})
        recognition.save()
        self.assertEqual(restore_missing(self.team, self.day, self.day, self.ctx['performance_employees'], self.me, apply=True)['rows'], 0)
        wrong = deepcopy(self.ctx['performance_employees']); wrong[0]['team_uuid'] = self.other_team
        with self.assertRaises(ValueError):
            restore_missing(self.team, self.day, self.day, wrong, self.me, apply=True)
