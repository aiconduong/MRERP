# ADR-0106: Dev và production chạy chung một VPS

- Status: `Accepted`
- Date: `2026-11-23`
- Deciders: Người dùng chốt ngày 23/11/2026: "chúng tôi đi theo quyết định bản dev và production chung 1 vps", sau khi xem so sánh một VPS và hai VPS.
- Related source of truth: [Hướng dẫn và vận hành](../05-huong-dan-va-van-hanh.md)
- Related open decision: OD-34 (đã đóng ngày 23/11 trong ADR này)
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: Ngày 21–23/11 ERP và CRM được dựng trên VPS mới `103.82.23.228`, mở tại `erp.mrecomapp.click`. Máy có 4 CPU và 7,7 GB RAM. Production trên VPS cũ (2 CPU, 4 GB) dùng khoảng 2 GB RAM, nên VPS mới còn đủ chỗ cho một bản dev có giới hạn. Người dùng chọn tiết kiệm một máy và chấp nhận production có thể chậm trong lúc đang thử trên dev.

## Decision

- **Production và dev chạy trên cùng VPS**, thành hai bộ Docker Compose tách biệt:

  | | Production | Dev |
  |---|---|---|
  | Tên | `erp.mrecomapp.click` | `dev.mrecomapp.click` |
  | Thư mục và project Compose | riêng | riêng |
  | Cơ sở dữ liệu, volume, mạng Docker | riêng | riêng, không dùng chung với production |
  | Khóa bí mật (`deploy.env`, khóa phiên, khóa mã hóa) | riêng | tạo mới, không chép từ production |
  | Google, Facebook, Webcake | bật | tắt: không reader, không worker, không lịch đồng bộ, không nhận webhook |
  | Tài nguyên | không giới hạn | RAM giới hạn (tổng khoảng 1,6 GB); CPU dùng mức ưu tiên thấp (`cpu_shares` 256, redis 128) cộng trần rộng từng dịch vụ |

- **Chỉ có một cổng web 80/443.** Caddy chia yêu cầu theo tên: `erp.` vào production, `dev.` vào dev.
- **Đưa thay đổi lên theo một chiều:** dựng một image có tag, đưa lên dev để thử, đạt thì đưa **đúng image đó** lên production. Không dựng lại image cho production. Production luôn có bản sao lưu trước khi đưa bản mới lên, và có cách quay về image cũ.
- **Thứ tự:** ban đầu định dựng dev sau khi chuyển production. Ngày 23/11 người dùng yêu cầu "bây giờ làm việc tách bản dev và product trên vps mới", nên tách ngay trên VPS mới trong lúc production thật vẫn chạy ở VPS cũ. Bên `mrerp-prod` trên VPS mới vẫn tắt reader, worker và nhận đơn cho tới ngày chuyển thật.
- **Dữ liệu dev** (người dùng chọn ngày 23/11): chép từ production rồi **ẩn thông tin khách** (tên, số điện thoại, địa chỉ khách đổi thành dữ liệu giả) trước khi dev mở ra ngoài. Đơn, chi phí và số tiền giữ nguyên để thử báo cáo.
- **Cửa vào dev** (người dùng chọn ngày 23/11): Caddy hỏi **một mật khẩu chung** (basic auth) trước khi hiện trang. Mật khẩu chỉ lưu trên VPS, không gửi qua chat hay Git. Từ 23/11, người dùng tự đặt tên và mật khẩu cổng bằng `/home/admin/dev/set-dev-gate.sh <tên>`. Script hỏi mật khẩu ngay trên máy, chỉ lưu mã băm trong `Caddyfile.prod` và tải lại Caddy, không làm gián đoạn production.
- **Quy tắc bắt buộc:**
  1. Dev luôn có giới hạn RAM và mức ưu tiên CPU thấp hơn production. Không đặt trần CPU quá nhỏ: ngày 23/11 trần 0,02–0,2 CPU làm container dev bị bóp CPU ngay cả lúc rảnh, áp lực CPU cả máy lên khoảng 60%. Sau khi đổi sang `cpu_shares` cộng trần rộng, áp lực CPU còn khoảng 9%.
  2. Cấm các lệnh dọn dẹp Docker toàn máy (`docker system prune`, `docker volume prune`…). Lệnh chỉ chạy trong project Compose của từng bên.
  3. Dev không bao giờ dùng khóa Facebook, Google hay Webcake của production.

## Consequences

- Tiết kiệm một VPS. Đổi lại:
  - lúc đang thử nặng trên dev, production có thể chậm, vì ổ đĩa và mạng vẫn dùng chung;
  - ổ đầy hoặc máy hỏng thì cả hai cùng dừng.
- Dev không tái hiện được tải thật của production. Nó chỉ thử được lỗi code, lỗi dữ liệu và lỗi riêng của máy hay mạng (ví dụ MTU). Sau mỗi lần đưa lên production vẫn phải kiểm ngay bằng API thật của màn hình.
- OD-34 đã chốt ngày 23/11: dữ liệu dev là bản chép production đã ẩn thông tin khách, cửa vào là mật khẩu chung. Danh sách người được giữ mật khẩu do người dùng quyết.
- Ẩn khách chạy trên cơ sở dữ liệu dev trước khi bật web dev. Nếu bước ẩn lỗi, dev không được mở ra ngoài.
