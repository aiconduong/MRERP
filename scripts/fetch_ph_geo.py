#!/usr/bin/env python3
"""Build the Philippine area-name table used to show Webcake addresses.

Webcake (Pancake) sends province/district/commune as codes such as ``63_219``.
This one-off script reads Pancake's public geo API and writes ``id -> name``
so CRM can show names without calling out at request time. Re-run only when
Pancake changes its geo codes.

    python scripts/fetch_ph_geo.py
"""
import json
import time
import urllib.request
from pathlib import Path

BASE = 'https://pos.pages.fm/api/v1/geo'
OUT = Path(__file__).resolve().parents[1] / 'apps/node-backend/packages/crm/src/domain/geo/ph.json'


def get(path):
    req = urllib.request.Request(f'{BASE}/{path}', headers={'User-Agent': 'mrecrm-geo-build', 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=30) as response:
        data = json.loads(response.read())['data']
    time.sleep(0.2)
    return data


def name(row):
    return str(row.get('name_en') or row.get('name') or '').strip()


def main():
    provinces = get('provinces?country_code=63')
    table = {'province': {}, 'district': {}, 'commune': {}}
    for province in provinces:
        pid = province['id']
        table['province'][pid] = name(province)
        for row in get(f'districts?province_id={pid}'):
            table['district'][row['id']] = name(row)
        for row in get(f'communes?province_id={pid}'):
            table['commune'][row['id']] = name(row)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(table, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n', encoding='utf-8')
    print(OUT, {k: len(v) for k, v in table.items()})


if __name__ == '__main__':
    main()
