# CRM multi-team load and update verification

Synthetic workload on an isolated copy. This harness must never point at a live database.

## Scope

- 100 distinct native ERP sessions, 8 Teams, 80 staff; initially 50 Ads staff.
- 80 ad accounts shared by 5 employees each: 400 employee/account associations.
- 200 campaigns/account/day, month-to-date history plus a restored local database.
- Real CRM HTTP handlers, signed ERP identity calls, Celery collection/publication,
  PostgreSQL and durable Webcake inbox. Only the external Meta adapter is simulated.
- 25-session warm-up, then 15 minutes at 100 sessions with scheduled collection,
  then 15 minutes at 100 sessions and 80 employee/day Reload submissions.
- Each browser-like client polls sales every 2 seconds and CPQC every 30 seconds
  after the previous request; navigates every 5–15 seconds. This closed-loop HTTP
  driver is not a browser render benchmark or an exact implementation of JS timers.
- Webhook feeder is sequential, with a minimum 0.5-second pause. Slow responses
  reduce the offered rate; it does **not** guarantee 2 incoming orders/second.

## Isolation and prerequisites

`prepare.py` derives the private native-identity QA Compose template at
`tmp/vps-qa/compose.json`. It creates new QA secrets and the internal-only Docker
project `mrerp-scale80-qa`, with no published ports and separate database volume.
Scripts guard database names `qa_erp`/`qa_crm`. The network must remain internal;
never mount live connector credentials. Do not run `prepare.py` over a running QA
environment: it rotates the QA database password and signing keys.

Restore read-only ERP/CRM dumps into the private QA databases before seeding.
Run `setup_erp.py` with ERP's Django shell; it creates synthetic identities and
logs in over HTTP. Run `setup_crm.py` with CRM's shell **once on a fresh clone**.
It disables cloned schedules and cancels unpublished cloned work inside QA before
creating synthetic accounts/policies. Keep dumps, cookies, manifest, configuration
and detailed results under Git-ignored `tmp/scale80`.

Start CRM, ERP, database, Redis, worker, beat, webhook worker, controller, driver
and feed only in this project. Start `watch.ps1` before creating `load-start`.
The monitor temporarily prevents idle sleep and stops this entire QA project after a failure of the
live session endpoint, latency above 1.5 seconds, or Windows free RAM below
500 MiB. This health probe does not measure every live application screen.

`controller.py` changes the synthetic source from USD 1 to 1.10 then 1.20 per
campaign. `enable80.py` changes only synthetic QA job titles for the second phase.
Expected current-day CPQC is respectively VND 5,775,000 and 6,300,000 per Ads
employee (200 campaigns × source amount × 26,250). These are test fixtures, not
a new business conversion policy.

App CPU limits total 8; CRM has a 2 GiB limit. Driver/feed/controller are outside
the app budget. This is not a full 16 GiB VPS emulator: Docker Desktop shares the
host with the running app, and PostgreSQL/cache memory is deliberately constrained.
Controller has 512 MiB for diagnostics; concurrent Django diagnostic processes
must not be started in smaller containers.

For the separate 20-campaign comparison, first finish and reconcile the heavy
run, stop its generators/workers, then use `resize_synthetic.py`. It deletes only
synthetic campaign rows outside IDs 1–20 and clears synthetic overlays; it is not
an application migration. Restart the QA worker to load the adapter's smaller
fixture, then run `light_control.py` and `light_driver.py`. Save heavy-run feed
results before starting a fresh feeder. `watch_light.ps1` temporarily prevents
idle sleep and requests feeder stop at completion, restoring the power request
in `finally`. Reject interrupted timings or expired-session runs; `relogin_qa.py`
renews only guarded synthetic accounts after such an interruption.

## Evidence and cleanup

- `load-results.json`: per-phase request counts, failures and endpoint p95. A
  status of `0` is a transport error/timeout, **not** an HTTP 500.
- `sync-results.json`, `reload-submissions.json`: source counts, reconciliation
  and submission acceptance. Receiving HTTP 202 is not evidence of completion.
- `webcake-sent.json`, `feed-errors.ndjson`: acknowledged sends, duplicate sends
  and transport failures. A timed-out send can still be accepted; reconcile the
  durable inbox and report ledger rather than equating timeout with lost order.
- `update-observations.json`: HTTP timings and committed/visible sales. The age
  of the latest committed row is not end-to-end event delivery latency.
- `resources.ndjson`, `live-monitor.json`: container samples and live safeguards.
- `crm-update-timing.spec.ts`: deterministic browser-clock verification of actual
  UI polling, version changes and error recovery; it does not replace load tests.

Stop generators and drain only synthetic jobs before final reconciliation. Record
OOM events for **each** container; distinguish harness failure from app failure.
Stop/remove only project `mrerp-scale80-qa` after retaining aggregate evidence.
Never delete or flush the live app's Redis/database/volumes. Remove QA cookies and
credentials when no longer needed. No live deployment or scheduler changes belong
to this benchmark.


For the fix rerun, `history_digest.py` records all fields of existing campaign,
SheetDay and Order rows before the workload. Run it with `QA_DIGEST_MODE=after`
after draining to verify the original rows byte-for-byte (canonical JSON hash).
The controller and fake Meta adapter must use the same QA Redis DB 0 so trigger
delivery and source counters agree. All preflights/interrupted attempts remain
separate from the final 30-minute workload. Conversion cache entries are now
compressed, bounded to 16 MiB before compression and 512 KiB stored, including
traces; publication signatures invalidate immediately. Report cache remains
scope-bound and never replaces per-request ERP authorization.

The driver drains campaign responses in 64 KiB chunks and retains only versions
from poll/statistics responses. It still downloads every response byte; it does
not measure browser JSON parsing/rendering. Its limit is 384 MiB, with
`MALLOC_ARENA_MAX=2` to bound glibc thread allocation fragmentation. The watchdog
stops QA if the driver exits before writing `load-done`.
