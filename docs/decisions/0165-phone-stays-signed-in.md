# ADR-0165: Điện thoại giữ đăng nhập tới khi đăng xuất

- Status: `Accepted`
- Date: `2026-12-18`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/platform/identity.ts` (nativeSessionAlive, touchNativeSession), [identity-and-authorization.md](../architecture/identity-and-authorization.md)
- Related open decision: `Không có`
- Supersedes: `Thời hạn phiên trên điện thoại của ADR-0069 (8 giờ / idle 30 phút)`
- Superseded by: `ADR-0187 (chỉ mục 2, thời hạn trên máy tính)`
- Status rationale: `Người dùng 18/12/2026: "tại sao trên điện thoại sau 1 ngày lại bị đăng xuất"; chọn "giữ cho đến khi được đăng xuất"`

## Context

- Phiên ERP hết hạn sau 30 phút không dùng, hoặc 8 giờ kể từ lúc đăng nhập.
- Nhân sự chấm công bằng điện thoại mỗi ngày nên sáng nào cũng phải nhập lại mật khẩu.

## Decision

1. Đăng nhập trên **điện thoại** thì phiên giữ tới khi người dùng đăng xuất. Trình duyệt chỉ cho giữ cookie tối đa 400 ngày, nên hạn là 400 ngày tính từ lần dùng gần nhất; mỗi lần dùng lại gia hạn.
2. **Máy tính** giữ luật cũ: 30 phút không dùng, tối đa 8 giờ.
3. Máy chủ nhận ra điện thoại theo tên trình duyệt (User-Agent) lúc đăng nhập và ghi vào phiên. Phiên đã mở trước bản này vẫn theo luật cũ tới lần đăng nhập sau.
4. Phiên điện thoại vẫn mất hiệu lực ngay khi: đăng xuất, khóa tài khoản, nghỉ việc hoặc đổi mật khẩu (trừ máy vừa đổi). Kiểm ở mỗi lần gọi như trước.

## Trade-offs và giới hạn

- Ai cầm được điện thoại đã mở khóa thì vào được ERP của người đó. Mất máy thì người đó đổi mật khẩu trên máy khác, hoặc nhờ HR đặt lại mật khẩu.
- User-Agent có thể giả, nên đây là luật tiện dụng, không phải hàng rào bảo mật. Người giả vẫn phải có mật khẩu đúng.
- iPad ở chế độ mặc định tự xưng là máy Mac nên theo luật máy tính.
- Trình duyệt xóa dữ liệu hoặc mở ẩn danh thì vẫn phải đăng nhập lại.

## Verification

- `identity_domain/test_native.test.ts`: điện thoại 90 ngày không dùng vẫn đăng nhập, dùng lại thì gia hạn, đăng xuất / đổi mật khẩu / nghỉ việc thì hết; máy tính vẫn hết sau 30 phút.
