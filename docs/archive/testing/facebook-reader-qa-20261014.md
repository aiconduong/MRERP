# Facebook reader isolation QA 14 October 2026

Scope: ADR-0035 local Docker. Fake credential/mutation tests run in isolated QA; live checks use only the reader GET operations. No Meta mutation was attempted.

## Results

- 117 CRM tests pass, including CEO source, Team/own scope, inactive employment/grants, snapshot consistency, retry/restart and source revision publication checks.
- 10 standalone reader tests pass with Docker `--network none`: mutation verbs, overrides, arbitrary URL/fields/batch/encoded path/unknown parameters rejected; GET/Bearer only; redirect blocked; permission/expiry sanitized; credential change during read rejected; missing certificate and server certificate used as client both rejected.
- QA browser flow CEO binds one fake account, resets, worker reads fake Meta via real mTLS, publishes and displays completed empty spend. Desktop and 390px mobile reviewed. Token input absent; panel defaults closed after reload.
- Actual local backend and worker: no Meta token file or Docker socket; TCP to graph.facebook.com:443, Internet IP:443, host.docker.internal ports 8000/8010/4173/2375 blocked. Reader reachable with mTLS. Frontend cannot resolve reader.
- Actual reader: UID/GID 65532, read-only root filesystem, drop ALL, no-new-privileges, no published ports. Only token and server TLS mounts; no database/source/Docker socket.
- Backup database and private token/TLS bundle completed before migration 0008. No active Facebook jobs at cutover. Business Order/AdCost counts unchanged after live acceptance. No debug/pilot password changes.
- Existing credential accepted by reader; one explicit EDU source selected, campaign snapshot completes and survives browser reload. Live amounts/account identifiers and screenshot retained privately outside Git, not in test fixtures.
- Migration drift and OpenAPI validation pass. Frontend build passes; lint exits 0 with existing warnings (including generated dist-qa output and React effect warnings). `git diff --check` passes.

## Remaining acceptance and limits

Live Meta GET success does not replace matching against Ads Manager UI. That visual comparison and signoff using actual Leader/employee accounts remain pending; backend role/scope behavior is covered in automated QA. This is source spend, not CPQC or full Team spend across all accounts.

The reader boundary protects CRM/app actions, not a host/Docker administrator or compromise of the reader itself. Meta token grants are unchanged. No production authentication decision, public deployment or CPQC integration is implied.

## Recovery

Keep previous snapshots on failure. Stop new fetches if isolation checks fail. Never roll back to mounting an admin Meta token in CRM. See [runbook](../../operations/facebook-source-local.md) and [contract](../../architecture/facebook-reader-contract.md).
