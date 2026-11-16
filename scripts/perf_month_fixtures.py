"""Full-month synthetic data for report speed work (Đợt A). Isolated CRM QA databases only.

Run inside the QA containers, ERP first then CRM:
  docker compose -f compose.crm-qa.yaml --env-file tmp/crm-qa/.env exec -T backend \
    python manage.py shell -c "exec(open('/qa-scripts/perf_month_fixtures.py', encoding='utf-8').read())"
  (same for crm-backend)

October 2026 (31 days), ALPHA sized like the EDU Team on the VPS (~31 USD accounts, 8 snapshots per
account per day, ~50k campaign-day rows, ~5,000 PHP orders), BETA and GAMMA about one fifth.
Deterministic (fixed seed); never touches local/demo/production data.
"""
import json
import random
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5
from zoneinfo import ZoneInfo
from django.conf import settings

output = Path('/qa')
database = settings.DATABASES['default']['NAME']
if settings.APP_ENV != 'test' or database not in {'mrerp_qa_crm', 'mrecrm_qa'}:
    raise RuntimeError('Only the isolated CRM QA databases are accepted')

ADS_TITLE = 'Nhân sự chạy Ads'
TEAMS = {'ALPHA': {'ads': 9, 'accounts': 31, 'products': 40, 'orders_per_day': 165, 'left': 2},
         'BETA': {'ads': 3, 'accounts': 6, 'products': 10, 'orders_per_day': 35, 'left': 0},
         'GAMMA': {'ads': 3, 'accounts': 6, 'products': 10, 'orders_per_day': 35, 'left': 0}}
FIRST, LAST = date(2026, 10, 1), date(2026, 10, 31)
ZONE = ZoneInfo('Asia/Ho_Chi_Minh')
SLOTS = (0, 2, 6, 9, 13, 15, 17, 20)  # 00:00 re-reads the previous day; the others read yesterday and today

if database == 'mrerp_qa_crm':
    from people_domain.models import Employee
    for code, spec in TEAMS.items():
        for number in range(1, 21):
            Employee.objects.filter(employee_code=f'QA-{code}-{number:02}').update(
                job_title=ADS_TITLE if number <= spec['ads'] else 'Nhân sự Test')
    print('ERP: Ads job titles set for the performance month fixture.')
else:
    from django.db import transaction
    from django.utils import timezone
    from crm_domain.models import (CampaignAccount, CampaignConnection, CampaignCoverage, CampaignDay, CampaignReset,
                                   CpqcPolicy, ProductReference, SalesExchangeRate, WebcakeReportBinding,
                                   WebcakeReportOrder, WebcakeSourceOrder)
    from crm_domain.product_mapping import key as product_key
    from crm_domain.sheet_metrics import preview_sheet, commit_sheet
    if CampaignDay.objects.filter(name__contains='-VIT-PERF ').exists():
        raise RuntimeError('Performance month fixture already present; recreate the QA crm-db volume to reseed.')
    refs = json.loads((output / 'references.json').read_text(encoding='utf-8'))
    teams = {t['code']: t for t in refs['teams']}
    rng = random.Random(20261116)
    days = [FIRST + timedelta(days=n) for n in range((LAST - FIRST).days + 1)]
    ceo_uuid = str(uuid5(NAMESPACE_URL, 'perf-month/ceo'))
    summary = {}
    with transaction.atomic():
        for code, spec in TEAMS.items():
            team = teams[code]['uuid']
            roster = sorted([e for e in refs['employees'] if e['team_uuid'] == team and e['code'].startswith(f'QA-{code}-')],
                            key=lambda e: e['code'])
            ads = roster[:spec['ads']]
            left = [{'uuid': str(uuid5(NAMESPACE_URL, f'perf-month/{code}/left/{n}')), 'code': f'QA-{code}-LEFT{n}',
                     'name': f'Nhân sự đã rời {n}'} for n in range(1, spec['left'] + 1)]
            people = ads + left
            products = [f'PERF {code} SACH {n:02}' for n in range(1, spec['products'] + 1)]
            for name in products:
                ProductReference.objects.create(team_uuid=team, name=name, name_key=product_key(name))
            connection = CampaignConnection.objects.get_or_create(team_uuid=team, defaults={'revision': 1, 'source_revision': 'a' * 64})[0]
            accounts, rules = [], []
            for a in range(spec['accounts']):
                account = CampaignAccount.objects.create(connection=connection, account_id=f'act_7731{list(TEAMS).index(code)}{a:04}',
                                                         name=f'PERF {code} Account {a:02}', currency='USD', timezone='Asia/Ho_Chi_Minh', available=True)
                accounts.append(account)
                rules.append({'account_id': account.account_id, 'currency': 'USD', 'rate': '26250'})
            # 3-4 campaigns per account, each owned by one person and one product (5% unknown product names).
            campaigns = {}
            for account in accounts:
                campaigns[account.pk] = []
                for c in range(rng.choice((3, 4))):
                    person = rng.choice(people)
                    product = rng.choice(products) if rng.random() > 0.05 else f'PERF {code} KHONG RO {rng.randint(1, 3)}'
                    alias = person['code'].replace('-', '')
                    campaigns[account.pk].append({'id': f'{account.account_id}-{c}', 'name': f'{alias}-VIT-{product}', 'person': person,
                                                  'base': Decimal(rng.randint(800, 9000)) / 100})
            rows, coverage = [], {}
            for day in days:
                for slot in SLOTS:
                    fetched = datetime.combine(day, time(slot, 4), ZONE)
                    span = [day - timedelta(days=1)] if slot == 0 else [day - timedelta(days=1), day]
                    span = [d for d in span if FIRST <= d <= LAST]
                    if not span:
                        continue
                    for account in accounts:
                        job = CampaignReset.objects.create(account=account, revision=1, source_revision='a' * 64, actor_uuid=ceo_uuid,
                                                           date_from=span[0], date_to=span[-1], currency='USD', timezone=account.timezone,
                                                           status='complete', fetched_at=fetched, finished_at=fetched, insights_only=True)
                        for d in span:
                            share = Decimal(1) if d < day else Decimal(slot) / 24
                            for c in campaigns[account.pk]:
                                spend = (c['base'] * share).quantize(Decimal('0.01')) if rng.random() > 0.08 else Decimal('0')
                                rows.append(CampaignDay(reset=job, campaign_id=c['id'], name=c['name'], source_status='ACTIVE', date=d, spend=spend,
                                                        website_leads=rng.randint(0, 20), employee_uuid=c['person']['uuid'], employee_name=c['person']['name'],
                                                        employee_code=c['person']['code'], team_uuid=team, basis='initial'))
                            coverage[(account.pk, d)] = job
                    if len(rows) > 20000:
                        CampaignDay.objects.bulk_create(rows, batch_size=5000); rows = []
            CampaignDay.objects.bulk_create(rows, batch_size=5000)
            CampaignCoverage.objects.bulk_create([CampaignCoverage(account_id=a, date=d, reset=job) for (a, d), job in coverage.items()], batch_size=5000)
            CpqcPolicy.objects.create(team_uuid=team, actor_uuid=ceo_uuid, date_from=FIRST, date_to=LAST, committed_at=timezone.now(),
                                      inventory_complete=True, rules={'mode': 'all_recognized', 'campaigns': [], 'accounts': rules})
            SalesExchangeRate.objects.create(team_uuid=team, month='2026-10', rate=Decimal('398'), version=1)
            # Webcake orders: one page per Ads person, PHP books, some without shipping, some without price, 5% not accepted.
            organization = f'perf-month-{code.lower()}'
            bindings = []
            for person in ads:
                page = uuid5(NAMESPACE_URL, f'perf-month/page/{person["uuid"]}')
                bindings.append(WebcakeReportBinding.objects.create(organization_id=organization, page_id=page, employee_uuid=person['uuid'], team_uuid=team,
                                                                    employee_code=person['code'], date_from=FIRST, new_orders_from=datetime.combine(FIRST, time(0), ZONE),
                                                                    price_mode='source', amount=None, currency='PHP'))
            sources, orders = [], []
            for day in days:
                for n in range(int(spec['orders_per_day'] * rng.uniform(0.8, 1.2))):
                    binding = rng.choice(bindings)
                    created = datetime.combine(day, time(rng.randint(0, 23), rng.randint(0, 59)), ZONE)
                    amount = None if rng.random() < 0.02 else Decimal(rng.choice((699, 799, 1099, 1499)))
                    shipping = None if rng.random() < 0.1 else '80'
                    details = {'product': rng.choice(products) if rng.random() > 0.04 else 'San pham chua map',
                               'normalized': {'version': 'webcake-books-php-v1', 'shipping': shipping, 'currency': 'PHP'}}
                    source = WebcakeSourceOrder(organization_id=organization, source_id=uuid5(NAMESPACE_URL, f'perf-month/{code}/{day}/{n}'),
                                                display_id=f'{code[0]}{day:%d}{n:04}', page_name=f'PERF {code}', source_created_at=created,
                                                source_updated_at=created, amount=amount, currency='PHP', details=details, last_seen_at=created)
                    sources.append(source)
                    orders.append((source, binding, day, amount))
            WebcakeSourceOrder.objects.bulk_create(sources, batch_size=5000)
            WebcakeReportOrder.objects.bulk_create([WebcakeReportOrder(source=s, binding=b, date=d, state='accepted' if rng.random() > 0.05 else 'pending',
                                                                       reason='', amount=a, currency='PHP', business_hash=f'{rng.getrandbits(128):032x}')
                                                    for s, b, d, a in orders], batch_size=5000)
            summary[code] = {'accounts': len(accounts), 'campaign_days': CampaignDay.objects.filter(team_uuid=team).count(),
                             'coverage': len(coverage), 'orders': len(orders), 'products': len(products), 'ads': len(ads), 'left': len(left)}
        # Older Sheet history on the first two days of ALPHA (a common real situation: Sheet before Webcake cutover).
        alpha = teams['ALPHA']['uuid']
        alpha_ads = sorted([e for e in refs['employees'] if e['team_uuid'] == alpha and e['code'].startswith('QA-ALPHA-')], key=lambda e: e['code'])[:3]
        ctx = {'role': 'ceo', 'employee_uuid': ceo_uuid, 'team_uuid': alpha, 'teams': refs['teams'],
               'employees': [{**e, 'job_title': ADS_TITLE} for e in refs['employees'] if e['team_uuid']]}
        orders_tsv = 'Ngày\tMã nhân sự\tDoanh số\n' + ''.join(f'0{d}/10\t{e["code"]}\t{1500000 + i * 250000:,}'.replace(',', '.') + '\n'
                                                            for d in (1, 2) for i, e in enumerate(alpha_ads))
        costs_tsv = 'Ngày\tMã nhân sự\tCPQC\n' + ''.join(f'0{d}/10\t{e["code"]}\t{400000 + i * 50000}\n' for d in (1, 2) for i, e in enumerate(alpha_ads))
        from crm_domain.models import SheetDay
        if SheetDay.objects.filter(team_uuid=alpha, date__range=('2026-10-01', '2026-10-02')).exists():
            print('Sheet history for 01-02/10 already present; kept as is.')
        else:
          preview = preview_sheet({'kind': 'sheet_metrics', 'team_uuid': alpha, 'from': '2026-10-01', 'to': '2026-10-02',
                                 'orders_tsv': orders_tsv, 'costs_tsv': costs_tsv}, ctx)
          commit_sheet(preview['uuid'], {'version': preview['version'], 'complete': True, 'reason': 'Perf month synthetic history'}, ctx)
    (output / 'perf-month.json').write_text(json.dumps({'month': '2026-10', 'teams': summary}, ensure_ascii=False, indent=1), encoding='utf-8')
    print('CRM performance month ready:', json.dumps(summary))
