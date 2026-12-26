# Nghiệm thu People account và employment lifecycle

## Trạng thái

**Đề xuất mục tiêu — Implementation hoàn tất, chờ người sở hữu sản phẩm nghiệm thu.** Tài liệu này không thay đổi trạng thái `Accepted` của People/HR Foundation trước đó và không chọn Identity Provider production.

## Điều kiện đạt

- `Hồ sơ của tôi` là một trang riêng; phần tài khoản và đổi mật khẩu nằm trong trang này, không tạo menu `Tài khoản của tôi` cạnh tranh.
- Staff chỉ sửa họ tên hiển thị, ngày sinh và địa chỉ của chính mình; server từ chối field ngoài allow-list.
- Khi HR tạo hoặc provision account, server sinh mật khẩu tạm, chỉ trả một lần và không ghi vào audit/log.
- HR/CEO reset, khóa và mở khóa account toàn công ty; Leader chỉ reset account của Employee trong Team mình lãnh đạo; server fail-closed ngoài scope.
- `Tạm nghỉ` khóa account nhưng giữ access bundle; `Nghỉ việc` khóa account và thu hồi bundle; `Kích hoạt lại` phục hồi trạng thái/bundle đã lưu.
- Không actor nào tự khóa account, tự đổi employment hoặc tự đổi access bundle qua endpoint quản trị.
- CSV import là all-or-nothing, chỉ tạo Employee `Thử việc` không account; CSV export không có password hay field nhạy cảm.
- CEO thấy toàn bộ People audit và quản lý access bundle trong Admin Panel. Từ [ADR-0129](../decisions/0129-people-two-views-org-chart.md) màn Nhân sự không còn tab Nhật ký; audit vẫn được ghi và API audit giữ giới hạn theo vai trò.
- Migration chạy `forward → reverse → forward`; OpenAPI validation, frontend lint/build, backend tests và E2E đều đạt.

## Điều kiện không đạt

- UI ẩn nút nhưng gọi API trực tiếp vẫn vượt scope.
- Password, token, CCCD hoặc địa chỉ xuất hiện trong security log/audit/CSV.
- Account bị cấp một phần khi Employee creation thất bại, hoặc ngược lại.
- Tạm nghỉ/nghỉ việc không khóa account, hoặc kích hoạt lại làm mất bundle trước đó.
- Admin Panel xuất hiện hoặc endpoint access bundle cho actor không có capability CEO.
- Tài liệu/màn hình Tiến độ tự đánh dấu `Accepted` trước khi người sở hữu sản phẩm nghiệm thu.

## Bằng chứng tự động hiện tại

- 60 backend tests đạt; People có 42 tests.
- Ba Playwright E2E đạt; hai luồng dành cho People Foundation và People account/employment lifecycle.
- OpenAPI validation không warning/error; frontend lint/build đạt.
- Migration `0005` đã chạy thành công theo thứ tự `forward → reverse → forward` trên database tạm.

## Còn ngoài phạm vi

- Identity Provider production và chính sách phiên/break-glass: **Chưa quyết định**.
- UI đọc lịch sử đăng nhập từ IdP production: **Chưa quyết định**.
- Payroll, công thức lương, loại phép và policy nghỉ: **Chưa quyết định** hoặc ngoài phạm vi hiện tại.

## Căn cứ

- [ADR-0010](../decisions/0010-people-account-and-employment-lifecycle.md)
- [People authorization matrix](../architecture/people-authorization-matrix.md)
- [People data contract](../architecture/people-data-contract.md)
- [Tiêu chí nghiệm thu chung](../04-tieu-chi-nghiem-thu.md)


## Hồi quy QA ngày 07/10/2026

[Báo cáo kiểm thử toàn diện MRERP](../archive/testing/mrerp-qa-20261007.md) ghi 207 backend và 33 E2E đạt trên môi trường Docker QA riêng, cùng kiểm tra cạnh tranh PostgreSQL, tải 5–10 phiên, worker/Redis và restore DB/media giả. Không seed/reset database local/demo; trạng thái nghiệm thu sản phẩm giữ riêng, không tự chuyển Accepted.

## Mã nhân sự — ADR-0040

HR/CEO sửa mã `MRE` + số với version hợp lệ; username mock đổi cùng transaction, UUID/password/quyền giữ nguyên. Trùng mã/username, version cũ, sai định dạng, thiếu quyền hoặc account/employment không hợp lệ phải bị chặn. Staff self-edit không đổi mã và projection basic không lộ username người khác. Create, provision sau, CSV và chuyển ứng viên dùng cùng quy tắc; account OIDC hiện từ chối rename trước mọi mutation local. Bằng chứng tự động ở `people_domain.test_employee_codes`; cleanup được chạy thử trên DB phục hồi trước khi áp dụng. Xem [ADR-0040](../decisions/0040-employee-codes-and-local-cleanup.md).

## Bàn giao username — ADR-0042

Yêu cầu đã chốt ngày 22/10/2026; nghiệm thu sản phẩm chờ người dùng. Kiểm tra HR tạo Staff mới từ người đã Nghỉ việc; login giữ nguyên, UUID/User/password mới; lịch sử và quyền cũ không chuyển. Kiểm tra ngày nghỉ/gia nhập, thông tin không lộ cho Staff/Leader, inactive actor/thiếu quyền/ngoài scope/self/OIDC bị chặn, rollback và gửi lặp không tạo người trùng. Kiểm tra account cũ không mở lại, sửa mã người mới không đổi login, nhiều lần bàn giao giữ chuỗi riêng. Không chạy fixture trên DB đang dùng.

### Bằng chứng kỹ thuật bàn giao — 22/10/2026

- PostgreSQL cô lập: 94 tests People/Mock Identity qua, gồm tranh chấp hai request chỉ một successor. Sau bổ sung guard không kế thừa debug persona, chạy lại 25 tests handover/Mock Identity, tất cả qua.
- Playwright `people-account-handover.spec.ts`: qua luồng HR tạo người cũ, nghỉ việc, bàn giao, thấy mật khẩu một lần, đóng khả năng kích hoạt lại; đăng nhập username cũ bằng mật khẩu mới và thấy đúng hồ sơ mới. Chỉ cho phép QA loopback cổng 4197.
- Frontend build/lint qua. OpenAPI validate không có error; 6 warning enum start/end period có sẵn. Migration tiến/lùi/tiến qua trên PostgreSQL QA.
- Snapshot local đã restore drill thành công trước migration; migration live chỉ thêm cột/bảng. Smoke HTTP qua Nhân sự, Team, Dashboard, Task, Documents, cầu nối và báo cáo CRM. Không bàn giao nhân sự thật trong QA; môi trường QA đã dọn.
- Nghiệm thu nghiệp vụ vẫn chờ người dùng; bản này áp dụng local Mock Identity, không phải rollout VPS/OIDC.
