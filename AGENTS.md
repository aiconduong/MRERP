# AGENTS.md — MRERP Platform

File này chỉ giữ quy tắc chung. **Không thêm dòng cho từng quyết định vào đây**: mỗi quyết định là một file riêng trong `docs/decisions/`, xem mục 8.

## 1. Phạm vi repository

Repository của hệ sinh thái MRERP: MRERP Core và MRECRM cùng một monorepo nhưng là hai phần triển khai riêng, ranh giới riêng. ASSETCONTROL và repository MREKANBAN nằm ngoài repository này.

Trạng thái nghiệm thu từng phần nằm ở [docs/06](docs/06-ke-hoach-trien-khai.md) và [roadmap](docs/product/roadmap.md): có mã không có nghĩa là đã nghiệm thu. Mục tiêu tích hợp đã chốt: liên kết tài nguyên ASSETCONTROL với MKTLogin qua API (ADR-0014); không đưa MKT City vào và không xây lại MKTLogin. Không mở rộng sang phạm vi mới khi người dùng chưa yêu cầu.

## 2. Đọc gì trước khi làm

Chỉ file này (và `CLAUDE.md`) là bắt buộc. Ngoài ra **chỉ đọc tài liệu của phần đang sửa**:

1. Mở [docs/README.md](docs/README.md), tìm dòng của phần đang sửa, đọc đúng các file ở dòng đó.
2. Cần quyết định đã duyệt: tìm theo tên phần trong `docs/decisions/` (`git grep -il "tin nhắn" docs/decisions`), đọc file liên quan, không đọc cả thư mục.
3. File lớn thì tìm theo mục, không đọc cả file.
4. Không đọc `docs/archive/`, trừ khi cần tra lịch sử.

Quy ước branch, commit, pull request và kiểm tra local nằm tại [CONTRIBUTING.md](CONTRIBUTING.md). Prototype chỉ là tham khảo giao diện, không dùng để suy ra backend, database, Identity, quyền, bảo mật hay kiến trúc.

## 3. Nhãn trạng thái quyết định

- **Đã chốt**: được phép dùng làm yêu cầu hoặc ràng buộc thiết kế.
- **Đề xuất mục tiêu**: hướng đi được lựa chọn để tiếp tục thiết kế, nhưng cần ADR được chấp nhận trước khi hiện thực nếu ảnh hưởng kiến trúc, bảo mật, dữ liệu hoặc vận hành.
- **Chưa quyết định**: không được tự biến thành quyết định. Phải dừng ở thiết kế, nêu lựa chọn và hỏi người dùng.
- **Không làm**: giới hạn chủ động của dự án.

Không được nâng trạng thái từ **Đề xuất mục tiêu** hoặc **Chưa quyết định** lên **Đã chốt** bằng suy luận.

## 4. Ưu tiên nguồn khi có mâu thuẫn

1. Xác nhận trực tiếp mới nhất của người dùng trong task hiện tại.
2. Source of truth chuyên sâu được liệt kê trong `docs/README.md`; các file `01–06` là đường đọc tóm tắt và phải dẫn về nguồn chịu trách nhiệm chính.
3. Code và kết quả chạy thực tế của product tương ứng.
4. ADR đã được chấp nhận và đã được phản ánh hoặc đang yêu cầu phản ánh vào source of truth.
5. Prototype, benchmark và tài liệu đề xuất cũ.
6. Suy luận của AI.

ADR đã được chấp nhận thay cho baseline ở mục 1, 5 và 6 trong đúng phạm vi ADR đó nói tới. Hai ADR nói khác nhau thì theo ADR được duyệt sau.

Chỉ viện dẫn “xác nhận trực tiếp mới nhất” khi xác nhận đó thực sự xuất hiện trong task hoặc tài liệu người dùng cung cấp. Khi phát hiện mâu thuẫn, phải nêu rõ các nguồn, trạng thái quyết định và tác động. Không âm thầm chọn một phương án nếu nó ảnh hưởng nghiệp vụ, quyền, dữ liệu, bảo mật, migration hoặc vận hành.

## 5. Ranh giới bắt buộc

- MRERP là nguồn chuẩn của Employee, Team, employment status và Task nghiệp vụ. Cấu hình MRE hiện dùng cơ cấu phẳng `CEO → Team → Employee`; Department không phải tầng tổ chức hoạt động.
- Identity Provider sở hữu credential, quy trình đăng nhập, subject và phiên SSO. Identity Provider cụ thể chưa được chọn.
- MRECRM sở hữu Customer, Order, Product, Channel, connector, FFM, đối soát và báo cáo CRM.
- ASSETCONTROL sở hữu Resource, Grant, Vault và audit tài nguyên; không gửi secret sang MRERP.
- MKTLogin là hệ thống bên ngoài vận hành môi trường/tài khoản Marketing. Mục tiêu cuối là tài nguyên được quản lý trong ASSETCONTROL liên kết với tài nguyên thật trong MKTLogin qua API; MRERP không clone MKTLogin và không sở hữu dữ liệu phiên của nó.
- MKT City không thuộc phạm vi dự án hiện tại.
- Hiện chỉ CEO và Leader được cấp quyền truy cập ASSETCONTROL. Việc mở cho đối tượng khác chưa được quyết định.
- MREKANBAN hiện tại chỉ tham chiếu Task MRERP bằng UUID và có thể sở hữu cấu hình view. Việc retire hay tiếp tục làm client/view chuyên sâu dài hạn chưa được quyết định.
- Không product nào đọc hoặc sửa trực tiếp database của product khác.
- Frontend không phải hàng rào bảo mật. Endpoint nhạy cảm phải fail-closed ở server.

## 6. Giới hạn chủ động

- Không phát triển MRERP trong repository hoặc permanent worktree ASSETCONTROL.
- Không import dữ liệu, secret hoặc Vault của Nhà ZUZU vào MRERP.
- Không chọn Identity Provider, service-to-service authentication, break-glass hoặc policy chưa chốt.
- Không chia microservice theo từng menu/module ở giai đoạn đầu.
- Không dùng link đơn thuần để tuyên bố đã tích hợp product.
- Không truyền access token qua URL hoặc lưu access token dài hạn trong `localStorage`.
- Không hard-code phòng ban, team hoặc cấp bậc MRE vào lõi authorization.
- Không gọi CRM hoặc ASSETCONTROL đồng bộ trong request tải Dashboard.

## 7. Yêu cầu khi thay đổi hệ thống

- Xác định product/module sở hữu dữ liệu trước khi sửa.
- Đọc [glossary](docs/glossary.md) và không tự tạo thuật ngữ cạnh tranh cho cùng một khái niệm.
- Ghi ADR cho quyết định kiến trúc thuộc nhóm **Đề xuất mục tiêu** hoặc khi giải quyết một mục **Chưa quyết định**.
- Nếu phát hiện khoảng trống mới có tác động dài hạn, bổ sung open decision thay vì âm thầm chọn phương án.
- Cập nhật source of truth liên quan khi ADR được chấp nhận. File này không phải nơi ghi ADR.
- Với endpoint nhạy cảm, tối thiểu phải test allowed, thiếu capability, ngoài scope, field redaction và account/employment không hợp lệ.
- Không đưa secret hoặc dữ liệu production vào Git, fixture hay tài liệu công khai.
- Giữ MRERP hoạt động khi integration khác tạm lỗi.
- Trước commit, chạy `python scripts/check_docs.py` và `git diff --check`.

## 8. Nhiều người cùng làm

Mục tiêu: hai người không cùng ghi vào một chỗ, và không ai đưa bản cũ đè lên bản mới.

**Quyết định mới (ADR)**

- Đặt tên file theo ngày và tên việc: `docs/decisions/20261225-ten-viec.md`. Không lấy số thứ tự nữa. ADR đã có số giữ nguyên số.
- Trong mã và tài liệu, nhắc tới bằng tên file, ví dụ `ADR 20261225-ten-viec`.
- Không thêm dòng vào file này, `docs/decisions/README.md` hay bản tóm tắt. Danh sách ADR là các file trong thư mục.
- Ngay dưới tiêu đề, ghi một câu tóm tắt đã đổi gì.

Cách chia việc, nhánh và đưa lên web: [CLAUDE.md](CLAUDE.md). Agent không tự nạp `CLAUDE.md` thì đọc nó trước khi commit. Gộp vào `main` là tự lên web thật.
