# QA — CPQC theo nhân sự/ngày

Ngày kiểm tra: 04/11/2026. Phạm vi: [ADR-0067](../decisions/0067-employee-day-cpqc-refresh.md).

## Kiểm thử tự động

PostgreSQL 16 cô lập, dữ liệu giả; không dùng DB vận hành để tạo fixture.

- `test_employee_cpqc`, `test_cpqc`, `test_selective_sync`: hồi quy tính tiền, immutable snapshot, nguồn lỗi rollback, quyền và publication.
- Chỉ nhân sự/ngày được chọn đổi tiền; trace giữ nguồn thật, nhân sự khác giữ số cũ.
- Campaign mới, chi phí về zero, nguồn mới; kiểm tra thiếu bỏ qua lượt người/ngày đã hoàn tất trong ngày.
- Hai request đồng thời trên PostgreSQL trả cùng collection; không tạo hai lượt.
- Nguồn lỗi không phát publication hoặc ghi đè coverage tốt; gửi lại publication không cộng dồn.
- Snapshot toàn tài khoản mới hơn thay thế overlay; đối chiếu tiền báo cáo không chênh với phạm vi đã công bố.
- Role, ngoài Team, ngoài nhân sự, mất phiên/quyền, pause và kiểm lại quyền chạy nền.
- Tháng đã đóng bị từ chối; lượt khác đang chạy trả 409.
- TypeScript `npx tsc --noEmit`, kiểm tra docs và whitespace.

## Nghiệm thu local

Đã bấm nút thật trong chi tiết CPQC, nhận POST và collection, đọc Facebook qua reader hiện hành, đủ trang và công bố. Đã đối chiếu trước/sau: chỉ nhân sự yêu cầu đổi tiền; UI ô ngày và tổng kỳ tự cập nhật. RankingSyncState nhận outbox, snapshot Ads lên cùng generation không lỗi. Nguồn chưa đủ toàn Team vẫn giữ trạng thái incomplete, không gọi là đầy đủ.

Bằng chứng runtime/screenshot lưu ngoài Git tại thư mục output local. Thời gian một lượt không phải cam kết hiệu năng hoặc chứng minh đủ mọi tài khoản công ty. Nút kiểm tra nguồn còn thiếu mới kiểm thử bằng nguồn giả, chưa chạy thêm một lượt toàn danh sách thật trong đợt nghiệm thu này.

Desktop/mobile giữ bảng, hai nút và tiến độ gọn; reviewer Impeccable trả ship cho phần mở rộng. Lỗi phát hiện khi QA: response rỗng bị client hiểu thành object; đã chặn render trạng thái không có UUID. Refresh theo revision giữ dữ liệu cũ, không làm biến mất nút/table trong lúc tải.

## Triển khai

Backup DB và image trước migration 0029; không reset. Backend, CRM worker, Beat, webhook worker và frontend dùng bản đồng bộ. Không bật pull Webcake hoặc xử lý đơn đang chờ kế toán. Quy tắc rollback có overlay đã phát hành theo ADR-0067.

## Hồi quy tạm dừng → Reload

04/11/2026: 84 test PostgreSQL cô lập đạt (`test_employee_cpqc`, `test_campaign_collection`, `test_selective_sync`). Tái hiện các khóa ở endpoint, unique collection và unique reset. Kiểm tra giữ payload paused, chờ worker lease, chuyển ready sang held, chặn resume chạy chồng, resume phục hồi payload và snapshot cũ không ghi đè CPQC mới. Giữ kiểm thử quota, quyền và hai yêu cầu đồng thời.

Đã sao lưu trước migration 0030. Thử trực tiếp trên UI TRUNGHM ngày 04/11: Reload được tiếp nhận 21 nguồn trong khi lượt 17:00 toàn Team vẫn paused. Đây là bằng chứng mở được lượt; chưa phải kết luận 21 nguồn đã hoàn tất hoặc số tiền đã đủ toàn Facebook.

05/11/2026: phát hiện launcher dùng mrerp-crm-backend cũ trong khi deployment override dùng mrerp-webcake-sync:local mới. Backend cũ thiếu can_refresh khiến UI ẩn Reload. Đã đồng bộ tag chuẩn và đổi override crm-backend về cùng mrerp-crm-backend; không đổi quyền hoặc ngày được lấy.


## Known-only Reload — 09/11/2026

- PostgreSQL: 116 tests passed (employee overlays, collections, schedules, selective discovery, current-month guards). Includes concurrent clicks, dry-run/idempotent legacy retirement, a failed source preserving old coverage, and cooperative background resume.
- Playwright: 2 isolated browser tests passed. Exact employee/day POST, known-source progress, retained money during pending/error, repeated-click prevention and close action. Synthetic requests intercepted; no Meta calls from browser tests.
- Frontend lint/build passed; existing lint warnings and bundle-size advisory remain. OpenAPI validation, docs checker and diff whitespace check passed.
- Wider report regression: 70 tests, 3 existing failures, 6 SQLite concurrency skips. The identical 3 failures reproduce on pre-change image `mrecrm-vps-native:qa-20261109` with network disabled: daily totals vs visible rows, unassigned employee group, historical person absent from current roster. These were still open at the initial Reload handover; see the resolution below for the subsequent report-test fix.
- Local deployment uses existing Compose configuration and reader/credentials. CRM backup and real before/after evidence are private in `tmp/cherry/`; no business records or secrets in fixtures. Legacy full-Team employee Reload jobs are retired independently of scheduled discovery.
- Real known-source run is checked using immutable source totals, stored campaign totals, employee overlay and unchanged common coverage. Do not equate completion of known sources with full Facebook discovery.


Real local acceptance completed: the selected employee/day reached all known sources, every source reconciliation difference was zero, baseline money was reproduced from immutable old snapshots, and campaign deltas summed exactly to the employee's before/after difference. Other employee totals and common account coverage remained unchanged. The scheduled collection automatically returned to collecting and retained its checkpoint. Private result JSON and the campaign-difference CSV are in `tmp/cherry/`.


## Resolution of three pre-existing report test failures — 09/11/2026

The three failures were stale assertions predating ADR-0070, not incorrect CPQC arithmetic. Resolving those three failures requires only corrected test expectations and stronger preservation assertions. No formula, UI, migration or live data changes. The broader PostgreSQL run also exposed the scheduler lock issue described below.

- Daily report: synthetic visible employee cost is 25,000; Team total is 28,000 including 3,000 shared cost. Assert that both date and Team aggregates retain 28,000, the cost-only day retains 3,000 with zero orders, and no synthetic unassigned employee row is shown.
- Unassigned Facebook spend: preserve 82.32 USD and 2,160,900 VND in source/CEO totals and unassigned aggregate. The real employee retains their Sheet sales/order row with unknown CPQC, rather than receiving the unassigned cost. Assert campaign source rows are unchanged and campaign names remain hidden.
- Historical employee absent from current ERP Ads roster: keep 2,160,900 VND in Team/day totals while personnel rows are hidden. Restore the current Ads reference and assert the original person and amount reappear with identical overall metrics and unchanged source rows.

Focused checks: 15 tests passed on SQLite. The complete related PostgreSQL run passed 166 tests with no skips or failures. Test database is separate from live CRM and Meta calls remain mocked.


Additional PostgreSQL finding: `run_schedule` called `stop_closed` before its non-blocking WriteLock acquisition, so cleanup could wait for an active publisher and defeat `skip_locked`. Move cleanup after acquiring the same lock; keep all month-boundary guards. A queued schedule whose row no longer exists now returns without error. The concurrency fixture now creates a real scheduled row rather than relying on the early return to mask a missing fixture. Tests cover fast return while a publisher holds the lock, consistent historical report reads, month closure and missing scheduled rows.

Local deployment verified: immutable pre-deployment CampaignDay rows match their SHA-256 digest after upgrade; CpqcPolicy contents and the CPQC calculation source file also match. Evidence and backup remain private under `tmp/report-regression/`. No frontend rebuild or data migration was performed.
