# ADR-0103: Hàng chờ giữ webhook Webcake khi CRM khởi động lại

- Status: `Accepted`
- Date: `2026-11-21`
- Deciders: Người dùng chốt ngày 21/11/2026, sau khi xem kết quả đối chiếu Sheet và CRM: "nếu sửa thì tôi chỉ đồng ý sửa webhook".
- Related source of truth: [Yêu cầu CRM](../product/crm-requirements.md), [ADR-0098](0098-webcake-auto-attribution-and-free-combo.md)
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: Ngày 21/11 kiểm tra log cổng webhook trên VPS từ 10/11. Gần như mọi lần Webcake gửi đều được nhận. Riêng 10 lần bị lỗi 502: 5 lần lúc 08:42 ngày 14/11 và 5 lần lúc 16:36 ngày 18/11, đúng lúc deploy khởi động lại `crm-backend`. Ngoài ra có 1 lần quá thời gian chờ ngày 19/11. Webcake gửi mỗi đơn một lần và không gửi lại, nên các đơn này mất khỏi CRM trong khi Sheet vẫn có.

## Decision

- Thêm dịch vụ `webcake-buffer` (Python, chỉ dùng thư viện chuẩn) giữa cổng nginx và `crm-backend`. Cổng gửi đường nhận webhook tới hàng chờ thay vì gửi thẳng vào CRM.
- **CRM đang chạy:** hàng chờ chuyển ngay yêu cầu sang CRM và trả lại đúng câu trả lời của CRM. Lỗi dữ liệu (4xx) vẫn trả về như cũ, không giữ lại.
- **CRM không trả lời, quá 15 giây, hoặc trả 5xx:**
  - hàng chờ ghi yêu cầu vào một tệp riêng (quyền 0600, trên volume riêng `webcake_buffer_spool`) rồi trả 202, nên Webcake coi đơn đã gửi thành công;
  - cứ 10 giây, hàng chờ gửi lại các tệp, đơn cũ trước, và xoá mỗi tệp khi CRM đã nhận;
  - trong lúc còn đơn cũ đang chờ, đơn mới cũng xếp sau để giữ đúng thứ tự.
- Gửi lặp một đơn không gây trùng, vì CRM nhận theo mã đơn và chỉ tăng số lần nhận.
- Image của hàng chờ được dựng một lần và ghim theo tag, không đi theo `CRM_VPS_IMAGE`. Vì vậy deploy CRM không khởi động lại hàng chờ.
- Log không ghi nội dung đơn, số điện thoại hay token. Log chỉ ghi mã trace, trạng thái và số đơn đang chờ.
- Cập nhật 23/11 ([ADR-0105](0105-webcake-delivery-rejection-log.md)): lượt bị từ chối ghi thêm một dòng log và một tệp tóm tắt (page, mã đơn, giờ đặt, kích thước) để CRM hiện trong tab "Nhật ký nhận đơn". Vẫn không ghi tên, số điện thoại hay token.

## Consequences

- Deploy CRM không còn làm mất đơn Webcake.
- Hàng chờ không giải quyết được hai việc dưới đây; cả hai vẫn cần đối chiếu với API Webcake (ADR-0098 mục 4):
  - đơn mà Webcake không gửi;
  - đơn bị huỷ sau khi gửi.
- Nếu chính hàng chờ hoặc volume của nó hỏng thì cổng trả 502 như trước. Hàng chờ có healthcheck tại `/healthz`, trả về số đơn đang chờ.
- Vận hành:
  - áp dụng cấu hình cổng mới bằng `nginx -s reload`, không khởi động lại cổng;
  - thêm `compose.webcake-buffer.yaml` vào lệnh `dc`.
- Test: `apps/mrecrm/webcake-buffer/test_buffer.py` kiểm tra:
  - đi thẳng khi CRM chạy;
  - lỗi 4xx trả về, không giữ;
  - giữ khi CRM tắt, rồi gửi lại đúng thứ tự;
  - giữ khi CRM trả 5xx;
  - từ chối sai đường dẫn và nội dung quá lớn.
