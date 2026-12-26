# QA Đổi thưởng gọn và bảng Ads — 23/10/2026

## Phạm vi

[ADR-0047](../../decisions/0047-compact-rewards-and-company-ads-ranking.md): hai tab, catalog HR, lịch sử own phân trang, projection Ads công ty, chuông tự cập nhật và mở đúng đơn nghỉ. Test theo mã win và tiền thưởng chưa triển khai.

## Kiểm thử

- Backend ERP: `rewards_domain` và `leave_domain.test_approver_routing`; kiểm quyền HR/CEO/Leader/Staff, thiếu capability, account/employment, own history >100, dữ liệu redacted và định tuyến thông báo.
- PostgreSQL database kiểm thử riêng: `RedemptionConcurrencyTests`; tồn cuối, hạn mức và retry giữ/hoàn sao không xử lý trùng. Không reset database đang dùng.
- Backend CRM: `test_rewards_leaderboard` và `test_sheet_metrics`; đối chiếu tổng Team với cùng nguồn report, chuyển Team, một UUID nhiều Team, null/0, đồng hạng, hai nguồn chi phí, tháng sai, fixed-purpose context và projection không có raw/PII.
- Playwright fixtures riêng: `rewards-compact.spec.ts` và `leave-approver-routing.spec.ts`; UI hai tab, lịch sử, version sửa quà, quyền HR/CEO, CRM lỗi độc lập, chuông 30 giây, deep link bị thu hồi quyền, desktop 1440/mobile 390.

## Trạng thái

Đã triển khai và kiểm chứng local, chờ người sở hữu sản phẩm nghiệm thu:

- 52 backend tests đạt: 23 ERP trên SQLite, 3 concurrency trên PostgreSQL riêng, 26 CRM. Bộ CRM projection được chạy lại sau chỉnh độ chính xác phép so sánh và vẫn đạt.
- 8 Playwright tests đạt (4 định tuyến người duyệt, 4 rewards/notification); ảnh desktop/mobile nằm trong thư mục ignored `.impeccable/review` của frontend. Các spec E2E cũ đã cập nhật đường mở hộp thoại; không chạy lại toàn bộ suite tuyển dụng/đánh giá trong đợt này.
- TypeScript, Vite build, migration drift, docs checker, diff whitespace đạt. OpenAPI validate không lỗi; giữ 6 cảnh báo tên enum chấm công đã có. Vite còn cảnh báo bundle lớn hơn 500 kB.
- Live HTTP bằng phiên tạm của nhân sự không có CRM grant: context và cả hai nguồn ranking trả thành công. Phiên kiểm thử được xóa sau kiểm tra, không cấp thêm CRM grant.
- Phạm vi context là 6 Team. Tháng 9 cả hai nguồn chưa có dữ liệu. Tháng 10 có 6 nhân sự; đối chiếu độc lập bằng API báo cáo CRM của Leader đang có quyền Team EDU: tất cả 6 người khớp doanh số, CPQC và hiệu số ở cả Sheet/API trực tiếp. Các Team khác chưa phát sinh dòng số liệu trong bảng tổng hiện tại.
- Chỉ 1 tài khoản HR có capability catalog. Giữ nguyên 77 nhân sự, 6 Team, 26 tài liệu, 1 đơn nghỉ và 1830 bản ghi chấm công. Catalog, redemption, star ledger và allowance trước/sau đều chưa có bản ghi; không seed phần thưởng hoặc sao vào runtime.
- Dịch vụ API ERP/CRM, frontend, worker và beat đang chạy. Trong rollout, phát hiện image worker/beat CRM cũ thiếu module của URLs API mới; đã trả riêng hai dịch vụ này về image trước cập nhật. Tính năng mới chỉ cần CRM API, không thay jobs nền.
- Snapshot trước migration: `backups/local-20261023T020821Z-9d3faa9e`, gồm ERP DB/media và CRM DB/media; checksum ERP và CRM dump đã ghi. Chưa chạy restore drill của snapshot này.

Không thay nghiệm thu sản phẩm bằng test xanh, không tuyên bố đã triển khai VPS/production.


### Đổi hạng Ads sang doanh số — 04/11/2026

13 test CRM (projection, service quyền, coverage) và 8 test ERP (snapshot, quyền, retry, xếp lại snapshot cũ) qua; frontend TypeScript/Vite build qua. Kiểm tra dữ liệu snapshot local tháng 10 và 11: mỗi tháng 7 dòng sau loại trừ, doanh số giảm dần. UI đang phục vụ revenue, không còn bộ chọn profit/ratio. Không gọi Facebook/Kanban, không sửa snapshot/nguồn tiền.

Chạy rộng report_integrity có một lỗi cũ: test_unassigned_money_is_retained_without_exposing_campaigns vẫn kỳ vọng dòng chưa phân bổ được hiển thị. Tái hiện cùng lỗi trên image before-ads-revenue trong DB QA riêng; không phải lỗi phát sinh do đổi thứ hạng. Không sửa kiểm thử này trong phạm vi hiện tại.
