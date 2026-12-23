# ADR-0188: Cho một người tự đăng ký điện thoại chấm công, không chờ HR duyệt

- Status: `Accepted`
- Date: `2026-12-23`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/clock_domain/views.ts`, [ADR-0180](0180-screen-lock-key-and-one-phone-wifi-clock.md)
- Related open decision: `Không có`
- Supersedes: `Mục 3 và 4 của ADR-0180, chỉ với người được cho phép`
- Superseded by: `Không có`
- Status rationale: `Người dùng 23/12/2026: "cho MRE050 không cần xin duyệt nữa đi". Cách làm (quyền theo từng người, chỉ khi đang chấm bằng wifi) do agent đề xuất.`

## Context

- Trình duyệt trên máy của MRE050 mất dữ liệu sau mỗi lần đóng, nên lần nào mở cũng thành máy mới và phải chờ HR duyệt.

## Decision

1. Thêm quyền theo từng người (`clock_domain_workmode.any_phone`). Người có quyền bấm **Đăng ký máy này** là dùng được ngay, không nhập lý do, không chờ HR.
2. Quyền chỉ có hiệu lực khi người đó đang được chấm bằng wifi và chưa hết hạn. HR đã từ chối một máy của họ thì máy sau lại phải chờ duyệt.
3. Mỗi lúc vẫn chỉ một máy được chấm: đăng ký máy mới thì máy cũ hết dùng. Vẫn phải nối wifi công ty.
4. Trình duyệt đang gắn với người khác vẫn bị từ chối.
5. Mỗi lần tự đăng ký đều ghi nhật ký (`device_auto_approved`).

## Consequences

- Với người có quyền, đồng nghiệp biết mật khẩu có thể chấm hộ từ tab ẩn danh hoặc trình duyệt khác. Chỉ bật cho từng người khi cần.
- Chưa có nút trên màn hình; bật hoặc tắt bằng lệnh trên máy chủ.
- Cần chạy `apps/node-backend/schema/erp-clock-any-phone.sql` trước khi đổi bản; chỉ thêm cột.

## Verification

- `clock.test.ts`: mất dữ liệu nhiều lần, mất cookie, máy giống máy đồng nghiệp, trình duyệt của người khác, yêu cầu đang chờ, máy bị từ chối, hết hạn chấm wifi.
