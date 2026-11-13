# ADR-0045 — Thư mục tài liệu và phục hồi thư viện local

- Trạng thái: **Accepted** theo yêu cầu trực tiếp ngày 22/10/2026.
- Data owner: `documents_domain` thuộc MRERP.

## Căn cứ

Người dùng yêu cầu hiển thị Tài liệu thành thư mục, HR được đổi tên và đưa toàn bộ tài liệu trước đợt dọn nhân sự vào thư mục đầu tiên **JD tuyển dụng**. Yêu cầu này cho phép khôi phục riêng thư viện; không phục hồi nhân sự/tài khoản đã xóa hoặc lùi dữ liệu các module khác.

## Quyết định

1. Thư mục một cấp `DocumentFolder` có UUID, tên duy nhất không phân biệt hoa/thường, version và timestamps. Document giữ FK `PROTECT` đến thư mục; migration gom bản ghi hiện có vào thư mục đầu tiên. Đổi tên không đổi UUID, document hoặc link/file.
2. HR/CEO dùng capability quản trị tài liệu hiện hành để tạo/đổi tên thư mục; không suy quyền từ tên vai trò. Rename dùng expected_version, transaction lock và audit; stale trả 409. Chưa thêm xóa thư mục hoặc thư mục lồng nhau.
3. Thư mục không cấp quyền đọc Document. Người xem thường chỉ nhận thư mục có tài liệu trong audience của mình; HR/CEO quản trị nhận các thư mục, nhưng số lượng vẫn tính theo tài liệu được phép đọc. Bộ lọc, archived và protected download giữ ACL hiện hành. Uploader chưa có thư mục nhìn thấy vẫn có thể phát hành tài liệu vào thư mục mặc định, theo scope cũ.
4. Khôi phục local từ snapshot trước cleanup, giữ UUID, URL, file, version, thời gian và trạng thái lưu trữ. Chủ sở hữu đã bị xóa được bàn giao cho HR hiện hành có quyền quản lý; không tái tạo tài khoản cũ. Audit ghi chủ cũ và nguồn snapshot. Version được giữ tên người tải gốc bằng snapshot; FK user có thể null cho lịch sử phục hồi khi user cũ không tồn tại. Upload mới vẫn luôn có actor hợp lệ.
5. Audience Team/Employee còn tồn tại được giữ. Audience đã bị xóa không được tự ánh xạ hoặc mở rộng thành company; trường hợp đã lưu trữ giữ hạn chế và ghi target cũ vào audit. Active document có audience không giải được phải dừng phục hồi.
6. Backup hiện trạng trước migration/restore; diễn tập trong DB riêng. Phục hồi chỉ ghi Documents và audit, đối chiếu fingerprint nhân sự, Team, account, công và KPI; kiểm checksum từng file. Không restore toàn bộ DB live.

## Kiểm tra và vận hành

API tests phải có allow/deny, thiếu quyền, ngoài scope, không lộ file/count, account khóa/nghỉ việc, duplicate, stale và audit. UI kiểm tạo/đổi tên, mở thư mục, phân trang tài liệu, mobile và Staff chỉ đọc. Migration thử trên DB bản sao có tài liệu; rollback app giữ schema bổ sung, không reverse migration sau khi có lịch sử phục hồi.

Nguồn chuẩn: [yêu cầu](../product/phase-3-requirements.md), [contract](../architecture/phase-3-contract.md), [quyền](../architecture/phase-3-authorization-matrix.md), [acceptance](../testing/phase-3-acceptance.md).
