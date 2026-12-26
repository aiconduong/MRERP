# Test strategy

Tài liệu này chịu trách nhiệm chính về chiến lược kiểm thử kỹ thuật. Điều kiện đạt/không đạt cấp sản phẩm nằm tại [04 — Tiêu chí nghiệm thu](../04-tieu-chi-nghiem-thu.md).

## 1. Trạng thái

**Đã chốt cho People/HR Foundation.** Chiến lược application được cụ thể hóa bằng acceptance scenarios và test suite của slice. Các module tương lai phải refinement riêng; kiểm tra tài liệu vẫn được thực thi bằng `scripts/check_docs.py` và GitHub Actions.

## 2. Các lớp kiểm thử

- Unit test cho policy, service/use case và logic thuần.
- API test cho contract, validation và authorization.
- Integration test cho database, queue và adapter trong phạm vi kiểm soát.
- Contract test giữa MRERP, CRM, ASSETCONTROL và MREKANBAN; adapter ASSETCONTROL–MKTLogin phải có contract test khi OD-27 được duyệt và integration được triển khai.
- E2E cho các luồng nghiệp vụ quan trọng.
- Migration/rollback test khi thay đổi dữ liệu hoặc identity mapping.
- Load/resilience test cho CRM worker, Dashboard snapshot và integration failure.

## 3. Authorization test bắt buộc

**Đã chốt.** Mỗi endpoint nhạy cảm tối thiểu phải có:

- Allowed.
- Denied do thiếu capability.
- Denied do ngoài scope.
- Field redaction hoặc absence.
- Denied khi account khóa hoặc employment kết thúc.

Thêm object-state/ownership test khi endpoint có object rule. Không tin role, team, owner hoặc capability từ client.

## 4. Contract và data ownership

Test phải chứng minh:

- UUID/mapping ổn định.
- Product không đọc database chéo.
- Snapshot không trở thành nguồn chuẩn.
- Contract version tương thích theo policy được duyệt.
- Payload không chứa field hoặc secret ngoài quyền.

## 5. Resilience

Các test cần có khi module tương ứng xuất hiện:

- CRM lỗi nhưng Dashboard vẫn tải snapshot.
- Snapshot hiển thị timestamp/stale state.
- Worker retry có giới hạn và không xử lý trùng.
- Queue backlog/resource limit không kéo sập MRERP.
- Backup có thể restore thành môi trường chạy được.

Ngưỡng timeout, retry, stale, RPO/RTO và tải mục tiêu vẫn **Chưa quyết định**.

## 6. Bằng chứng nghiệm thu

- Test command và kết quả.
- Test data không chứa dữ liệu production.
- Contract diff khi payload thay đổi.
- Migration/rollback evidence.
- Authorization matrix cho phạm vi đã hiện thực.
- Load/restore evidence khi thay đổi có rủi ro tương ứng.

Story chỉ được đưa sang `Ready` khi đạt [Definition of Ready](definition-of-ready.md). Đây là cổng đầu vào của backlog, không thay thế Definition of Done hoặc điều kiện đạt/không đạt cấp sản phẩm.

## 7. Kiểm tra repository

Mọi thay đổi tài liệu vẫn phải được kiểm tra; slice application bổ sung test backend và frontend build/lint:

- Tất cả relative Markdown link resolve được.
- Có đúng một đường đọc `01–06` và mỗi file dẫn tới tài liệu chuyên sâu.
- Mọi statement quyết định quan trọng có nhãn trạng thái.
- Open decision ID không trùng và được tham chiếu từ source liên quan.
- Không có scaffold/dependency ngoài phạm vi được yêu cầu.
- Không có secret, credential thật hoặc dữ liệu production.
- Không có mô tả biến prototype thành production source.

Lệnh chuẩn:

```text
python scripts/check_docs.py
git diff --check
python apps/mrerp/backend/manage.py test people_domain mock_identity leave_domain dashboard_domain feed_domain task_domain preferences_domain recruitment_domain performance_domain documents_domain rewards_domain
npm --prefix apps/mrerp/frontend run lint
npm --prefix apps/mrerp/frontend run build
python scripts/test_qa_guards.py
# Chỉ chạy với database/cổng QA riêng và env theo hướng dẫn fixture:
python scripts/qa_e2e.py --output tmp/qa-e2e
```

Bằng chứng Foundation trước đây ghi 42 backend tests và hai Playwright E2E trọng yếu. Các E2E chứng minh Foundation cùng account/employment lifecycle xuyên UI/API/database; chúng không thay thế authorization tests chi tiết ở backend.

Leave/Attendance có backend và Playwright evidence cho Staff tạo/sửa đơn → Leader duyệt → HR thấy/điều chỉnh công dự kiến có loại ngày lễ. Dashboard/Feed/Task bổ sung test audience, scope, state, recurrence và protected download. Bằng chứng giai đoạn đó ghi 87 backend tests và 6 luồng Playwright E2E; không dùng số lịch sử làm kết quả hiện tại.

**Từ 23/12/2026:** workflow `.github/workflows/repository-quality.yml` kiểm máy chủ Node và giao diện đang chạy trên production, khi có pull request vào `main` hoặc push vào `Staging`, `main`. Pull request vào `Staging` chỉ qua cổng nhẹ `staging-gate.yml`. Các lệnh Django ở trên thuộc bản cũ, chỉ còn chạy tay bằng `django-cu.yml`. Lệnh hiện hành nằm ở [CLAUDE.md](../../CLAUDE.md).

Đợt [QA toàn diện ngày 07/10/2026](../archive/testing/mrerp-qa-20261007.md) có 207 backend và 33 E2E đạt; CI bổ sung `performance_domain` và runner reset/seed từng spec, workbook giả, guard database. Xem [hướng dẫn fixture](../../apps/mrerp/frontend/e2e/fixtures/README.md) trước khi chạy. Worker/Beat phải dừng khi reset QA; diễn tập queue/restore dùng môi trường riêng. Đây là bằng chứng local, workflow GitHub chưa chạy trong đợt này và nghiệm thu vẫn do người sở hữu sản phẩm.

## 8. Tài liệu liên quan

- [Tiêu chí nghiệm thu](../04-tieu-chi-nghiem-thu.md)
- [Definition of Ready](definition-of-ready.md)
- [Task acceptance scenarios Phase 1](phase-1-task-acceptance.md)
- [Dashboard, Feed và Task acceptance](dashboard-feed-task-acceptance.md)
- [People acceptance scenarios Phase 1](phase-1-people-acceptance.md)
- [People readiness register](phase-1-people-readiness.md)
- [People account/lifecycle acceptance](people-account-lifecycle-acceptance.md)
- [Identity và phân quyền](../architecture/identity-and-authorization.md)
- [Deployment](../operations/deployment.md)

## Team mặc định và phân nhóm Trend — 11/11/2026

Đã chạy 16 test PostgreSQL QA (`test_crm_team_read`, `test_trend_split`): đúng Team, không nâng quyền từ Team mặc định, CEO/BackOffice, Team bất hoạt, tài khoản khóa/nghỉ việc, chuyển Leader có audit/history và chạy lại không trùng. Bốn test Playwright kiểm tra nhân sự/CEO/BackOffice, deep link, bỏ chọn Team và reload; build frontend và kiểm tra tài liệu đạt.

VPS: image ERP/frontend `team-defaults-20261111`. MRE0 kiểm tra bảy màn hình Orders, Quảng cáo, ba tab báo cáo, Đối soát và Webcake đều mặc định EDU; không có lỗi JavaScript, màn hình chọn Team giữ sau reload. Context thật xác minh MRE016→EDU, MRE054→EDU, MRE005→Trend Test, MRE020→Trend Ads. Hash hồ sơ EDU và 19 Staff Trend trước/sau giống nhau. CRM API/workers/reader và dữ liệu nghiệp vụ không được triển khai lại trong đợt này. Sao lưu ERP và cấu hình trước thay đổi; image trước giữ để rollback.

Chưa hoàn tất phân nhóm 19 Staff Trend: chờ danh sách người dùng đã hẹn cung cấp; không tự suy vị trí Ads/Test.

## Blacklist gọn và lựa chọn Trend — 11/11/2026

Frontend `blacklist-compact-20261111` kế thừa bản báo cáo `report-compact-20261111`. Năm kiểm thử Playwright trên bundle production: danh sách chỉ SĐT/thao tác, thêm số với kiểm tra đầu vào, xác nhận/hủy bỏ chặn, audit/version khi lưu, tìm kiếm/trạng thái, bỏ Trend cũ và BackOffice khỏi lựa chọn CRM, giữ mặc định/deep link/Team trống. Desktop/mobile đã kiểm tra ảnh. Build TypeScript/Vite và check tài liệu đạt.

VPS MRE0 kiểm tra chỉ đọc: Trend Ads/Test có trong lựa chọn, Trend cũ không hiện; Blacklist 1.995 đang chặn và 1 đã bỏ chặn, không cột lý do/nguồn, không lỗi JavaScript. Hash file blacklist trước/sau giống nhau; worker, Beat, reader và database không được recreate. Không chuyển 19 Staff Trend chưa phân nhóm và không sửa dữ liệu EDU.
