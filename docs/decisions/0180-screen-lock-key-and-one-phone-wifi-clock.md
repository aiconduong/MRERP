# ADR-0180: Chấm công bằng mã hình / PIN của máy; chấm wifi chỉ trên một điện thoại đã đăng ký

- Status: `Accepted`
- Date: `2026-12-22`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/clock_domain/views.ts`, [ADR-0154](0154-phone-clock-in-from-work-mrecom.md)
- Related open decision: `Không có`
- Supersedes: `Phần chấm wifi trên máy của người khác thì chờ HR duyệt của ADR-0154`
- Superseded by: `Mục 3 và 4, chỉ với người được cho phép: ADR-0188`
- Status rationale: `Người dùng 22/12/2026: "điện thoại cũ là mã pin hoặc vẽ hình (register với máy của họ đang khóa màn hiện tại); trường hợp không được cả 2 cái trên thì mới chấm công bằng wifi (nhưng vẫn phải block có người chấm hộ), check theo thiết bị (cẩn thận trường hợp 2 tab, tab ẩn danh, 2 browser khác nhau)"; không dùng ảnh, máy chung hay máy chấm công.`

## Context

- Có người dùng điện thoại không vân tay / Face ID, chưa cài khóa màn hình, hoặc quá cũ (có thể không có camera). Chấm chỉ bằng wifi thì chấm hộ được.

## Decision

1. Máy không có vân tay / Face ID đăng ký khóa bằng mã hình, PIN hoặc mật mã đang có của máy. ERP không tạo PIN riêng.
2. Máy chưa cài khóa màn hình thì ERP chỉ cách cài. Không cài được hoặc máy không tạo được khóa thì nhờ HR cho chấm wifi (lý do, ngày hết hạn). Bổ sung 22/12/2026: trình duyệt báo "không dùng được khóa" thì ERP không kết luận là máy chưa có khóa, vẫn cho bấm Tạo khoá; trang mở trong app khác (Zalo, Messenger) thì chỉ mở bằng Safari hoặc Chrome.
3. Người chấm wifi chỉ chấm được trên **một trình duyệt của một điện thoại đã đăng ký cho mình**. Tab thứ hai trên máy đồng nghiệp, tab ẩn danh, profile khác, trình duyệt khác đều bị chặn. Đổi máy hoặc trình duyệt thì HR duyệt.
4. Lần chấm wifi đầu của một máy được so với điện thoại của mọi người (hệ điều hành, màn hình, tên máy). Giống máy của người khác thì chờ HR duyệt, HR thấy giống máy của ai.
5. Không chụp ảnh khi chấm wifi.

## Consequences

- Trình duyệt không cho đọc số máy, nên hai điện thoại cùng loại cũng giống nhau và phải chờ HR duyệt một lần. Màn hình của máy người khác chỉ có sau khi họ chấm lần đầu trên bản này.
- Xóa dữ liệu trình duyệt thì phải nhờ HR đặt lại thiết bị.
- Đưa hẳn điện thoại cho đồng nghiệp (và cho biết PIN nếu máy có khóa) thì vẫn chấm hộ được.
- Người đang được chấm wifi phải đăng ký điện thoại từ lúc lên bản này. Điện thoại phím bấm không mở được ERP nên không tự chấm được.
- Cần chạy `apps/node-backend/schema/erp-clock-wifi-device.sql` trước khi đổi bản; chỉ thêm cột.

## Verification

- `clock.test.ts`: tab thứ hai, tab ẩn danh, trình duyệt khác, máy đồng nghiệp có khóa, HR duyệt / từ chối, máy tính bị từ chối.
