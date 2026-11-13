"""Summarize local QA evidence without identities, cookies or source records."""
import json
from pathlib import Path

root = Path(__file__).resolve().parents[2] / 'tmp/scale80'
load = json.loads((root/'load-results.json').read_text(encoding='utf-8-sig'))
sync = json.loads((root/'sync-results.json').read_text(encoding='utf-8-sig'))
live = json.loads((root/'live-monitor.json').read_text(encoding='utf-8-sig'))
reconciliation = json.loads((root/'final-reconciliation.json').read_text(encoding='utf-8-sig'))
times = sorted(r['live_ms'] for r in live)
report = {
    'load': load,
    'sync': [{k: v for k, v in phase.items() if k not in ('people', 'source_fetches', 'money_mismatches')}
             | {'money_mismatch_count': len(phase['money_mismatches']),
                'source_fetches': sum(phase['source_fetches'].values()),
                'distinct_sources': len(phase['source_fetches'])} for phase in sync],
    'live': {'samples': len(live), 'failed': sum(not r['live_ok'] for r in live),
             'p95_ms': times[min(len(times)-1, int(len(times)*.95))], 'max_ms': max(times),
             'minimum_free_windows_mib': min(r['free_windows_mib'] for r in live)},
    'reconciliation': {k: reconciliation[k] for k in (
        'completed_people', 'pending_people', 'cost_mismatch_completed', 'sales_mismatch',
        'reported_cpqc', 'reported_sales', 'unchanged_initial_rows', 'initial_changed_spend',
        'reconciliation_mismatches', 'source_fetches', 'distinct_sources', 'source_overlaps',
        'main_feed', 'cost_ledger_mismatches')},
    'history_verified': json.loads((root/'history-verified.json').read_text()),
}
(root/'summary.json').write_text(json.dumps(report, indent=2))
print(json.dumps(report, indent=2))
