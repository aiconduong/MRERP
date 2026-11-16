"""Report speed check for Đợt A: dump every report response + time it, then diff old vs new.

Dump (inside the isolated QA crm-backend container; the working directory decides which code runs):
  docker compose -f compose.crm-qa.yaml --env-file tmp/crm-qa/.env exec -T -w <code root> \
    -e PERF_LABEL=old -e PERF_CACHE=redis crm-backend \
    python manage.py shell -c "exec(open('/qa-scripts/perf_month_compare.py', encoding='utf-8').read())"
Diff (host):  python scripts/perf_month_compare.py diff tmp/crm-qa/perf/old-redis tmp/crm-qa/perf/new-redis

Product report responses are compared on the fields the screen reads (the Đợt A payload trim keeps exactly
those); every other endpoint must be byte-identical after JSON normalisation.
"""
import json
import os
import statistics
import sys
import time
from pathlib import Path

MONTH = ('2026-10-01', '2026-10-31')
ROW_KEEP = {'key', 'date', 'count', 'value', 'ad_cost', 'name', 'employee_code', 'employee_uuid', 'cost_complete', 'ratio_applicable'}
TOP_KEEP = {'source', 'metrics', 'team_metrics', 'groups', 'coverage', 'issues', 'ads', 'selected_employee', 'sales_display'}


def screen_view(data):
    """What the product screen reads (see Đợt A plan #8)."""
    out = {k: data[k] for k in TOP_KEEP if k in data}
    for name in ('metrics', 'team_metrics'):
        if name in out:
            out[name] = {k: out[name].get(k) for k in ('count', 'value', 'ad_cost')}
    out['groups'] = {g: [{k: r[k] for k in ROW_KEEP if k in r} for r in data.get('groups', {}).get(g, [])]
                     for g in ('employee_uuid', 'employee_date', 'date')}
    out['coverage'] = {'metrics': {m: {'days': v.get('days')} for m, v in data.get('coverage', {}).get('metrics', {}).items()}}
    out['issues'] = bool(data.get('issues'))
    return out


def diff(old_dir, new_dir):
    old_dir, new_dir = Path(old_dir), Path(new_dir)
    bad, same = [], 0
    for path in sorted(old_dir.glob('*.json')):
        if path.name == 'timings.json':
            continue
        other = new_dir / path.name
        if not other.exists():
            bad.append(f'missing in new: {path.name}'); continue
        a, b = json.loads(path.read_text(encoding='utf-8')), json.loads(other.read_text(encoding='utf-8'))
        if path.name.startswith('products__'):
            a, b = screen_view(a), screen_view(b)
        if json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True):
            same += 1
        else:
            bad.append(f'DIFFERENT: {path.name}')
    print(f'identical {same}, different/missing {len(bad)}')
    for line in bad[:40]:
        print('  ' + line)
    timings = {}
    for label, d in (('old', old_dir), ('new', new_dir)):
        for row in json.loads((d / 'timings.json').read_text(encoding='utf-8')):
            timings.setdefault(row['id'], {})[label] = row
    print(f"\n{'call':58} {'old s':>7} {'new s':>7} {'old q':>6} {'new q':>6} {'old KB':>7} {'new KB':>7}")
    for call, t in timings.items():
        o, n = t.get('old', {}), t.get('new', {})
        print(f"{call[:58]:58} {o.get('seconds', 0):7.2f} {n.get('seconds', 0):7.2f} {o.get('queries', 0):6} {n.get('queries', 0):6} {o.get('kb', 0):7.0f} {n.get('kb', 0):7.0f}")
    return 1 if bad else 0


def dump():
    from unittest.mock import patch
    from django.conf import settings
    from django.core.cache import cache
    from django.db import connection, reset_queries
    from rest_framework.test import APIClient
    label = os.environ['PERF_LABEL'] + '-' + os.environ.get('PERF_CACHE', 'off')
    repeats = int(os.environ.get('PERF_REPEATS', '3'))
    out = Path('/qa/perf') / label
    out.mkdir(parents=True, exist_ok=True)
    contexts = json.loads(Path('/qa/perf/contexts.json').read_text(encoding='utf-8'))
    settings.DEBUG = True  # query counting only; nothing is written
    caching = getattr(settings, 'CRM_REPORT_CACHE_ENABLED', False)
    client, current = APIClient(), {}
    timings = []
    with patch('crm_domain.identity.fetch_context', side_effect=lambda request: current['ctx']):
        def call(call_id, path, params, measure=True):
            seconds, queries, response = [], [], None
            for _ in range(repeats if measure else 1):
                if caching:
                    cache.clear()  # cold: isolated QA Redis database only
                reset_queries()
                started = time.perf_counter()
                response = client.get(path, params, HTTP_X_REPORT_FRESH='1')
                seconds.append(time.perf_counter() - started)
                queries.append(len(connection.queries))
            body = json.dumps(response.data, sort_keys=True, ensure_ascii=False, default=str)
            if response.status_code != 200:
                print('HTTP', response.status_code, call_id, body[:300])
            (out / f'{call_id}.json').write_text(body, encoding='utf-8')
            row = {'id': call_id, 'status': response.status_code, 'seconds': round(statistics.median(seconds), 3),
                   'queries': queries[-1], 'kb': len(body.encode()) / 1024}
            timings.append(row)
            print(f"{row['seconds']:6.2f}s {row['queries']:4}q {row['kb']:7.0f}KB  {call_id}", flush=True)
            return response.data

        for who, ctx in contexts.items():
            current['ctx'] = ctx
            for team in ctx['teams']:
                base = {'team': team['uuid'], 'from': MONTH[0], 'to': MONTH[1]}
                tag = f"{who}__{team['code']}"
                total = call(f'products__{tag}__team', '/api/v1/crm/reports/products/', base)
                for person in (total or {}).get('ads', []):
                    call(f"products__{tag}__{person['code']}", '/api/v1/crm/reports/products/', {**base, 'employee': person['uuid']})
                call(f'mkt__{tag}', '/api/v1/crm/reports/', {**base, 'report_source': 'facebook_sheet'})
                call(f'mktproduct__{tag}', '/api/v1/crm/reports/', {**base, 'report_source': 'facebook_sheet', 'view': 'product_day'}, measure=False)
                products = [r for r in (total or {}).get('groups', {}).get('employee_uuid', []) if not str(r.get('key', '')).endswith('/unknown')]
                if products:
                    product = str(products[0]['key']).split('/')[-1]
                    call(f'sources__{tag}', '/api/v1/crm/reports/products/sources/', {**base, 'report_product': product}, measure=False)
                    call(f'history__{tag}', '/api/v1/crm/reports/products/sources/', {**base, 'report_product': product, 'kind': 'history'}, measure=False)
    (out / 'timings.json').write_text(json.dumps(timings, indent=1), encoding='utf-8')
    print('dumped', len(timings), 'calls to', out)


if len(sys.argv) >= 4 and sys.argv[1] == 'diff':
    raise SystemExit(diff(sys.argv[2], sys.argv[3]))
elif os.environ.get('PERF_LABEL'):
    dump()
