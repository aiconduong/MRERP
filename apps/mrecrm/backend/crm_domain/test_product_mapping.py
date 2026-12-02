from copy import deepcopy
from uuid import uuid4
from io import StringIO
import json
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import SimpleTestCase
from django.test import TransactionTestCase
from django.db import connection, close_old_connections
from unittest import skipUnless
from concurrent.futures import ThreadPoolExecutor
from .product_mapping import resolve_campaign, resolve_webcake, campaign_candidate, key, load_catalog, Catalog, repair_encoding, product_candidates
from .models import ProductReference
from .test_cpqc import CpqcTests


def catalog(name='JUICE – GREEN JUICE FOR GOLDEN HEALTH'):
    return [dict(uuid=str(uuid4()),name=name,name_key=key(name),aliases=[],version=1)]


class ProductResolutionTests(SimpleTestCase):
    def test_reversible_encoding_collapses_only_one_clean_canonical(self):
        clean = catalog('ALPHA – BETA')
        broken = catalog('ALPHA â€“ BETA')
        original = deepcopy(clean + broken)
        c = Catalog(clean + broken)
        self.assertEqual(len(c), 1)
        self.assertEqual(c.redirects[broken[0]['uuid']], clean[0]['uuid'])
        self.assertEqual(resolve_campaign('NV-VIT-ALPHA â€“ BETA', c)['product_uuid'], clean[0]['uuid'])
        self.assertEqual(clean + broken, original)
        for value in ['ĐÂY LÀ SÁCH', 'ALPHA & BETA', 'BOOK-2', 'MALFORMED â€']:
            self.assertEqual(repair_encoding(value), value)
        duplicate = Catalog(clean + catalog('ALPHA – BETA') + broken)
        self.assertEqual(resolve_campaign('NV-VIT-ALPHA – BETA', duplicate)['reason'], 'ambiguous_alias')

    def test_unquoted_single_and_verified_radio_product(self):
        c = catalog('BOOK: A GUIDE')
        p = {'fields':{'radio':{'radio_input_1':'Buy 1 BOOK: BOOK: A GUIDE = 799 PHP + 80 PHP Shipping COD',
                              'radio_input_2':'BOOK: A GUIDE'}}}
        before = deepcopy(p)
        self.assertEqual(resolve_webcake(p,c)['product_uuid'], c[0]['uuid'])
        self.assertEqual(product_candidates(p), ['BOOK: A GUIDE'])
        self.assertEqual(p,before)
        p['fields']['radio'].pop('radio_input_2')
        self.assertEqual(resolve_webcake(p,c)['product_uuid'], c[0]['uuid'])
        p['fields']['radio']['radio_input_2']='OTHER'
        c += catalog('OTHER')
        self.assertEqual(resolve_webcake(p,c)['product_uuid'], c[-1]['uuid'])

    def test_buy_one_colon_item_like_the_usb_pages(self):
        from .product_mapping import purchase_titles
        c = catalog('SKETCHUP LIBRARY USB') + catalog('PIANO')
        p = {'fields':{'radio':{'radio_input_1':'Buy 1: Sketchup Library USB = 1299 PHP + 80 PHP Shipping COD • Cash on delivery',
                              'radio_input_2':'SKETCHUP LIBRARY USB'}}}
        self.assertEqual(resolve_webcake(p,c)['product_uuid'], c[0]['uuid'])
        p['fields']['radio'].pop('radio_input_2')
        self.assertEqual(resolve_webcake(p,c)['product_uuid'], c[0]['uuid'])
        # The explicit form product still wins; other counts and multi-item labels are not singles.
        p['fields']['radio']['radio_input_2'] = 'PIANO'
        self.assertEqual(resolve_webcake(p,c)['product_uuid'], c[1]['uuid'])
        self.assertEqual(purchase_titles('Buy 10 Books = 999 PHP'), (False, []))
        self.assertFalse(purchase_titles('Buy 1: ALPHA + BETA = 999 PHP')[0])

    def test_combo_primary_requires_verified_explicit_field(self):
        c = catalog('ALPHA') + catalog('BETA') + catalog('OTHER')
        p = {'fields':{'radio_input_1':'Buy COMBO: 1 BOOK: "ALPHA" + 1 BOOK: "BETA" = 1299 PHP, Free shipping',
                       'radio_input_2':'ALPHA'}}
        self.assertEqual(resolve_webcake(p,c)['product_uuid'], c[0]['uuid'])
        p['fields']['radio_input_2']='OTHER'
        self.assertEqual(resolve_webcake(p,c)['product_uuid'], c[2]['uuid'])
        p['fields'].pop('radio_input_2')
        self.assertEqual(resolve_webcake(p,c)['reason'], 'combo_primary_unknown')
        p['fields']['radio_input_1']='Buy COMBO 2 BOOKS = 1299 PHP, Free shipping'
        p['fields']['radio_input_2']='ALPHA'
        self.assertEqual(resolve_webcake(p,c)['product_uuid'], c[0]['uuid'])
        p['fields']['radio_input_1']='Buy COMBO 2 BOOKS BETA + OTHER = 1299 PHP, Free shipping'
        self.assertEqual(resolve_webcake(p,c)['product_uuid'], c[0]['uuid'])
        self.assertEqual(resolve_webcake({'fields':{'radio_input_2':'ALPHA'}},c)['reason'],'missing_selection')

    def test_explicit_primary_and_offer_titles_are_not_global_aliases(self):
        c = catalog('FOOD AND BUSINESS') + catalog('FOOD & BUSINESS')
        p = {'fields': {'radio_input_1': 'Buy COMBO (1 BOOK: "FOOD & BUSINESS" + "OTHER") = 100 PHP',
                        'radio_input_2': 'FOOD AND BUSINESS'}}
        self.assertEqual(resolve_webcake(p,c)['product_uuid'], c[0]['uuid'])
        self.assertEqual(len(Catalog(c)), 2)
        p['product'] = 'FOOD & BUSINESS'
        self.assertEqual(resolve_webcake(p,c)['reason'], 'conflicting_product_fields')
        p.pop('product')
        p['fields'].pop('radio_input_2')
        self.assertEqual(resolve_webcake(p,c)['reason'], 'combo_primary_unknown')
        p['fields']['radio_input_1'] = 'Buy COMBO 2 BOOKS PIANO = 100 PHP'
        self.assertEqual(product_candidates(p), [])

    def test_new_campaign_suffix_is_bounded_and_preserves_product_punctuation(self):
        c = catalog('ALPHA-BETA')
        for suffix in ['-EDU 110', '-EDU 110 - ĐH 03', '-1/11 BÀI1 P2', '-EDU95 - TEST 01 - CAMP 03']:
            self.assertEqual(resolve_campaign('NV-VIT-ALPHA-BETA'+suffix,c)['product_uuid'], c[0]['uuid'])
        # 01/12/2026: like the Sheet rule (product, whatever follows), a catalog name at the start of the body
        # followed by '-' names the product even when the note is unknown (test_campaign_prefix.py).
        self.assertEqual(resolve_campaign('NV-VIT-ALPHA-BETA-EDU SPECIAL',c)['source'], 'campaign_catalog_prefix')
        self.assertIsNone(resolve_campaign('NV-VIT-ALPHA-BETAX-EDU SPECIAL',c)['product_uuid'])

    def test_real_campaign_shapes_and_aliases(self):
        c=catalog()
        for tail in [' - Test 22/10 VD6 Scale','-23/10 - Bản sao','-[ADA1F9FE9C94]-23/10-TEST-3 - Bản sao']:
            r=resolve_campaign('LINHTX-VIT-'+c[0]['name']+tail,c)
            self.assertEqual(r['product_uuid'],c[0]['uuid'])
        # Sheet rule: the third '-' segment is the product, whatever follows it.
        self.assertEqual(resolve_campaign('LINHTX-VIT-'+c[0]['name']+'-unrecognized',c)['product_uuid'],c[0]['uuid'])
        self.assertEqual(resolve_campaign('LINHTX-VIT-'+c[0]['name']+'-unrecognized',c)['source'],'campaign_sheet_segment')
        self.assertEqual(campaign_candidate('LINHTX-VIT-BOOK-2'),'')
        c[0]['aliases']=['JUICE GOLDEN HEALTH']
        self.assertEqual(resolve_campaign('LINHTX-VIT-JUICE GOLDEN HEALTH - Test 22/10',c)['product_uuid'],c[0]['uuid'])

    def test_sheet_segment_like_the_accounting_sheet(self):
        c=catalog('GREEN KITCHEN FOR HEALING')+catalog('GREEN KITCHEN FOR HEALING-[]')  # junk catalogue row
        for name in ['VIETEDU-VIT-GREEN KITCHEN FOR HEALING-Edu88-VD4-10/11 - Cắm id',
                     'DUONGEDU-VIT-GREEN KITCHEN FOR HEALING-11/11 VID1',
                     'LUYENEDU-VIT-GREEN KITCHEN FOR HEALING-[]-6/11 - Bản sao',
                     'VIETEDU-VIT-GREEN KITCHEN FOR HEALING-VD3-Edu97-12/11-Cắm id - Pixel nấu ăn',
                     'VIETEDU-VIT-green kitchen for healing -[AD2C1FC01D61]-Edu88-VD3-7/11']:
            self.assertEqual(resolve_campaign(name,c)['product_uuid'],c[0]['uuid'],name)
        self.assertIsNone(resolve_campaign('NV-VIT-NOT IN CATALOGUE-1/11',c)['product_uuid'])
        self.assertIsNone(resolve_campaign('NV-VIT',c)['product_uuid'])

    def test_no_partial_or_fuzzy_matching(self):
        c=catalog('ROLL')
        for name in ['ROLLS','ROLLING','ROLLS-other-suffix']:
            self.assertIsNone(resolve_campaign('LINHTX-VIT-'+name,c)['product_uuid'])
        self.assertEqual(resolve_campaign('LINHTX-VIT-ROLL-other-suffix',c)['product_uuid'],c[0]['uuid'])
        self.assertIsNone(resolve_campaign('ROLL',c)['product_uuid'])
        c+=catalog('ROLL')
        self.assertEqual(resolve_campaign('LINHTX-VIT-ROLL',c)['reason'],'ambiguous_alias')

    def test_real_payload_literal_and_nested_book_selection(self):
        c=catalog()
        p={'product':'product','fields':{'radio':{'ads':'TRUONGEDU','radio_input_2':'Buy 1 Book "JUICE – GREEN JUICE FOR GOLDEN HEALTH" = 699 PHP + 80 PHP Shipping COD'}}}
        before=deepcopy(p)
        self.assertEqual(resolve_webcake(p,c)['product_uuid'],c[0]['uuid'])
        self.assertEqual(p,before)
        p['fields']['radio']['radio_input_2']='Buy Combo 2 Books "JUICE – GREEN JUICE FOR GOLDEN HEALTH" + "SALADS AND COLD DISHES" = 1199 PHP + Freeship'
        self.assertEqual(resolve_webcake(p,c)['reason'],'combo_primary_unknown')
        p['product']=c[0]['name']
        self.assertEqual(resolve_webcake(p,c)['product_uuid'],c[0]['uuid'])
        p['fields']['product']='UNKNOWN'
        self.assertEqual(resolve_webcake(p,c)['reason'],'explicit_product_unmapped')

    def test_combo_one_title_and_multiple_choices_do_not_guess(self):
        c=catalog('BOOK')
        p={'fields':{'radio':{'combo':'Buy Combo 2 Books "BOOK" = 1199 PHP + Freeship'}}}
        self.assertEqual(resolve_webcake(p,c)['reason'],'combo_primary_unknown')
        p['fields']['radio']['combo']=['Buy 1 Book "BOOK" = 699 PHP + 80 PHP ship','Buy 1 Book "OTHER" = 699 PHP + 80 PHP ship']
        self.assertEqual(resolve_webcake(p,c)['reason'],'multiple_selections')
        self.assertEqual(resolve_webcake({'product':'product'},c)['reason'],'missing_selection')


class ProductReferenceIntegrationTests(CpqcTests):
    def test_encoding_redirect_keeps_source_rows_and_team_scope(self):
        from .product_report import product_filter
        from rest_framework.exceptions import PermissionDenied
        clean = ProductReference.objects.create(team_uuid=self.team,name='ALPHA – BETA',name_key=key('ALPHA – BETA'))
        broken = ProductReference.objects.create(team_uuid=self.team,name='ALPHA â€“ BETA',name_key=key('ALPHA â€“ BETA'))
        before = list(ProductReference.objects.values())
        self.assertEqual(product_filter(str(broken.pk),self.team),str(clean.pk))
        self.assertEqual(product_filter(str(clean.pk),self.team),str(clean.pk))
        with self.assertRaises(PermissionDenied):product_filter(str(broken.pk),str(uuid4()))
        self.assertEqual(list(ProductReference.objects.values()),before)

    def test_mapping_does_not_change_mkt_money_or_scope(self):
        from .models import CampaignDay
        CampaignDay.objects.all().update(name='NV001-VIT-JUICE – GREEN JUICE FOR GOLDEN HEALTH - Test 22/10 VD6 Scale')
        self.publish()
        before=self.report().data
        ProductReference.objects.create(team_uuid=self.team,name='JUICE – GREEN JUICE FOR GOLDEN HEALTH',name_key=key('JUICE – GREEN JUICE FOR GOLDEN HEALTH'))
        after=self.report().data
        self.assertEqual(before,after)
        detail=self.report(view='product_day').data
        self.assertEqual(detail['metrics'],before['metrics'])
        self.assertEqual(detail['product_costs']['rows'][0]['name'],'JUICE – GREEN JUICE FOR GOLDEN HEALTH')
        self.assertEqual(detail['product_costs']['rows'][0]['product_uuid'],str(ProductReference.objects.get().pk))
        self.assertEqual(load_catalog(uuid4()),[])
        self.assertEqual(detail['product_costs']['ad_cost'],before['metrics']['ad_cost'])

    def test_reconciliation_dry_run_and_apply_idempotent(self):
        output=StringIO()
        call_command('reconcile_products',team=self.team,stdout=output)
        self.assertEqual(ProductReference.objects.count(),0)
        first=json.loads(output.getvalue())
        self.assertTrue(first['inbox_unchanged'])
        for _ in range(2):
            call_command('reconcile_products',team=self.team,apply=True,actor=self.me,reason='QA reporting reference discovery',stdout=StringIO())
        self.assertEqual(ProductReference.objects.filter(team_uuid=self.team).count(),1)

    def test_alias_change_version_scope_collision_and_audit(self):
        from .models import Audit
        a=ProductReference.objects.create(team_uuid=self.team,name='ALPHA',name_key='alpha')
        b=ProductReference.objects.create(team_uuid=self.team,name='BETA',name_key='beta')
        options=dict(team=self.team,product=a.pk,expected_version=1,actor=self.me,reason='Verified matching source title',stdout=StringIO())
        for overrides in [dict(team=uuid4()),dict(expected_version=9),dict(alias=['BETA']),dict(alias=['product'])]:
            with self.assertRaises(CommandError):
                call_command('set_product_aliases',**{**options,**overrides})
        call_command('set_product_aliases',**options,alias=['FIRST BOOK'])
        a.refresh_from_db()
        self.assertEqual(a.version,2)
        self.assertEqual(resolve_campaign('NV001-VIT-FIRST BOOK',load_catalog(self.team))['product_uuid'],str(a.pk))
        self.assertEqual(Audit.objects.filter(action='product.reference.aliases').count(),1)
        with self.assertRaises(CommandError):
            call_command('set_product_aliases',**options,alias=[])
        # An alias must not be auto-discovered as a second canonical product.
        from .models import CampaignDay
        CampaignDay.objects.all().update(name='NV001-VIT-FIRST BOOK')
        call_command('reconcile_products',team=self.team,apply=True,actor=self.me,reason='QA alias discovery check',stdout=StringIO())
        self.assertEqual(ProductReference.objects.filter(team_uuid=self.team).count(),2)


@skipUnless(connection.vendor == 'postgresql', 'Row locks require PostgreSQL')
class ProductReferenceConcurrentTests(TransactionTestCase):
    def test_concurrent_alias_claim_has_one_winner(self):
        from .models import WriteLock, Audit
        WriteLock.objects.get_or_create(pk=1)
        team,actor=uuid4(),uuid4()
        products=[ProductReference.objects.create(team_uuid=team,name=name,name_key=name.lower()) for name in ('ALPHA','BETA')]
        def claim(product):
            close_old_connections()
            try:
                call_command('set_product_aliases',team=team,product=product.pk,expected_version=1,
                    actor=actor,alias=['SHARED TITLE'],reason='Concurrent QA alias claim',stdout=StringIO())
                return 'ok'
            except CommandError:
                return 'conflict'
            finally:
                close_old_connections()
        with ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(claim,products))
        self.assertCountEqual(results,['ok','conflict'])
        self.assertEqual(Audit.objects.filter(action='product.reference.aliases').count(),1)
        self.assertEqual(resolve_campaign('NV001-VIT-SHARED TITLE',load_catalog(team))['reason'],'matched')
