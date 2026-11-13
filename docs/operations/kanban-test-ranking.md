# Vận hành bảng Test MREKANBAN

Theo [ADR-0048](../decisions/0048-kanban-test-ranking.md). MRERP đọc API chuyên dụng qua HTTPS; không đọc database Kanban. Không dùng phiên CEO để đồng bộ.

## Cấu hình riêng

- MRERP: `config-private/kanban-ranking/client.json`, `signing.pem`; Compose chỉ mount thư mục này read-only vào backend tại `/run/kanban-ranking`. `MRERP_KANBAN_RANKING_CONFIG` mặc định `/run/kanban-ranking/client.json`.
- Client có `origin` HTTPS, `key_id`, `private_key_path`, `authors` (ID Kanban → Employee UUID), `workspaces` (workspace UUID → Team UUID).
- Kanban: `MRE_TEST_RANKING_CONFIG=/data/config/test-ranking.json`, chứa `public_keys` và `sources` (month, workspace_id, board_id, column_id). Không có private key trên Kanban.
- Không đưa những file này hoặc backup/credential thật vào Git. Khóa ký không đi qua URL, trình duyệt hoặc localStorage.

## Bổ sung tháng và nhân sự

Khi có bảng tháng mới, xác minh workspace/bảng/cột win bằng UUID rồi bổ sung một nguồn tháng tương ứng. Không tìm cột bằng từ khóa WIN chung. Một cột chỉ xuất hiện một lần trong một kỳ. Board chưa cấu hình trả trạng thái chưa cấu hình, không giả thành 0. Nếu cột/bảng/workspace bị xóa hoặc lưu trữ, API báo lỗi nguồn; cần đối chiếu trước khi sửa cấu hình.

Khi có tác giả mới, đối chiếu đúng người rồi liên kết ID Kanban với Employee UUID. Không tự ghép tên viết tắt; không tái sử dụng liên kết người cũ cho người mới chỉ vì cùng mã nhân sự/tên đăng nhập. Một người có nhiều workspace vẫn chỉ một dòng tổng, giữ đóng góp từng Team. Chưa ghép, thiếu hoặc nhiều tác giả được đếm vào Cần xác nhận, không cộng điểm.

Bản này tổng kết theo kỳ từ dữ liệu nguồn hiện hành. Chưa có khóa sổ tự động, snapshot kết quả cuối tháng hoặc UI giải quyết tranh chấp tác giả. Không sửa bình luận Kanban để ép kết quả.

## Khóa và lỗi

JWT Ed25519 tối đa 30 giây, ràng buộc method/path/query, issuer/audience/scope. Để đổi khóa: thêm public key mới trên Kanban, đổi key ID/private key ở MRERP, kiểm kết nối, rồi gỡ key cũ. Thu hồi khẩn cấp bằng cách gỡ key ID tương ứng. Đồng hồ hai máy phải đồng bộ. Client lùi thời điểm phát hành 2 giây trong cùng cửa sổ 30 giây để chịu lệch nhỏ; hạn còn lại khi gửi khoảng 28 giây, không nới thời hạn phía server.

MRERP timeout 8 giây, không theo redirect, giới hạn payload; lỗi nguồn chỉ làm bảng Test báo lỗi và cho thử lại. Ads/Đổi thưởng vẫn độc lập. Thông báo lỗi không chứa token, URL riêng hoặc nội dung nguồn.

## Triển khai và quay lui

Chạy kiểm thử quyền/phạm vi/đếm mã/redaction; sao lưu nhất quán trước cutover, giữ bản mã hóa ngoài VPS và thử restore. Chỉ cập nhật service web Kanban và backend/frontend MRERP liên quan; không reset dữ liệu. Không có migration trong thay đổi này.

MRERP luôn dùng cả `compose.yaml` và `compose.crm.yaml`. Kanban luôn dùng `docker-compose.yml` và `deploy/docker-compose.vps.yml` cùng env file hiện hành. Giữ image trước phát hành. Khi có lỗi, đổi riêng image service bị ảnh hưởng về baseline và tạo lại service đó, không đảo dữ liệu nghiệp vụ hoặc khởi động lại worker/CRM không liên quan.
