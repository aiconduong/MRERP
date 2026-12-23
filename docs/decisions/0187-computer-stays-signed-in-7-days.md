# ADR-0187: Máy tính giữ đăng nhập 7 ngày

- Status: `Accepted`
- Date: `2026-12-23`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/platform/identity.ts` (COMPUTER_AGE, nativeSessionAlive, touchNativeSession), [identity-and-authorization.md](../architecture/identity-and-authorization.md)
- Related open decision: `Không có`
- Supersedes: `Thời hạn phiên trên máy tính (8 giờ / idle 30 phút) của ADR-0069, ADR-0089 và ADR-0165 mục 2`
- Superseded by: `Không có`
- Status rationale: `Người dùng 23/12/2026: nhân sự phản ánh để web một thời gian là bị đăng xuất; chọn "Giữ 7 ngày"`

## Context

- Trên máy tính, phiên hết sau 30 phút không dùng hoặc 8 giờ kể từ lúc đăng nhập.
- ERP chỉ tự gọi máy chủ khi tab đang hiện. Tab bị ẩn, cửa sổ thu nhỏ hoặc máy ngủ quá 30 phút thì bị tính là không dùng, dù người đó vẫn đang làm việc.
- Đăng nhập lúc 8 giờ sáng thì khoảng 16 giờ bị đăng xuất dù dùng liên tục.
- Đo ngày 23/12: 18 trên 31 phiên máy tính đã im quá 30 phút, tức là quay lại sẽ phải đăng nhập.

## Decision

1. Đăng nhập trên **máy tính** thì phiên giữ 7 ngày tính từ lần dùng gần nhất; mỗi lần dùng lại đếm lại từ đầu. Không còn giới hạn tính từ lúc đăng nhập.
2. **Điện thoại** không đổi (ADR-0165).
3. Phiên máy tính đang mở và còn hiệu lực được chuyển sang luật mới ở lần dùng tiếp theo, không phải đăng nhập lại.
4. Phiên vẫn mất hiệu lực ngay khi: đăng xuất, khóa tài khoản, nghỉ việc hoặc đổi mật khẩu (trừ máy vừa đổi).

## Trade-offs và giới hạn

- Máy dùng chung mà quên đăng xuất thì người ngồi sau vào được tài khoản đó trong tối đa 7 ngày kể từ lần dùng cuối. Máy dùng chung phải đăng xuất khi xong.
- Trình duyệt xóa dữ liệu khi đóng hoặc mở ẩn danh thì vẫn phải đăng nhập lại.
- Admin dùng ERP như người khác vẫn tự hết sau 12 giờ (ADR-0101).

## Verification

- `identity_domain/test_native.test.ts`: gần đủ 7 ngày không dùng vẫn đăng nhập, quá 7 ngày thì hết; dùng đều thì không có giới hạn tổng; phiên mở theo luật cũ được gia hạn khi dùng; đổi mật khẩu hoặc nghỉ việc thì hết ngay.
