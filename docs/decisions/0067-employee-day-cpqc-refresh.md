# ADR-0067 — Lấy lại CPQC theo nhân sự/ngày

- Status: `Accepted`
- Date: 2026-11-04
- Approval: Người dùng yêu cầu nút lấy lại đúng người/ngày trong chi tiết CPQC và xác nhận triển khai.

## Quyết định

MRECRM sở hữu thao tác này. CEO/Leader theo Team hiện hành được yêu cầu lấy lại; không mở quyền mới cho Ads/Staff. Giữ bridge chạy nền đã duyệt, reader, quota, checkpoint và giới hạn tháng hiện tại. Lịch sử tháng đã đóng vẫn chỉ đọc.

`cpqc/refresh/` nhận Team, UUID nhân sự, ngày và chế độ `known` hoặc `missing`. Known chọn các tài khoản từng nhận diện người đó; missing chọn các tài khoản cấu hình chưa có lượt lấy riêng người/ngày đủ trang trong ngày hiện tại. Mỗi tài khoản được chọn vẫn đọc toàn bộ campaign/phân trang đúng một ngày. Không chỉ lấy các campaign đang hiện trên trang chi tiết. Lượt khác đang mở trả 409; cùng người/ngày trả lại cùng collection. Không hủy lượt theo lịch hoặc tạo tác vụ song song trùng tài khoản.

Lượt dùng collection selective hiện có, metadata `kind=employee_day`. Worker kiểm lại quyền ERP trước lấy và trước công bố. Không lưu session/token. Beat phục hồi tiến độ/công bố khi đóng trình duyệt. Pause/resume giữ cơ chế hiện có; giới hạn nguồn không được bỏ qua.

Nguồn account/day được lưu immutable và đối chiếu như hiện hành. Migration 0029 bổ sung EmployeeCampaignCoverage, chỉ công bố phần thuộc UUID được yêu cầu; CampaignCoverage toàn tài khoản không đổi. Báo cáo trộn các dòng nguồn đúng phạm vi: người được lấy lại dùng snapshot mới, người khác giữ snapshot cũ. Mọi dòng trace giữ reset/fetched_at thật. Không chép số tiền giữa snapshot hoặc cộng thêm vào tổng đã có.

Overlay chỉ được dùng khi mới hơn coverage toàn tài khoản. Lượt toàn nguồn mới hơn thay thế overlay tự nhiên. Campaign mới xung đột với chủ sở hữu đã công bố phải dừng để đối chiếu toàn nguồn; không để cùng campaign được cộng cho hai người. Không suy thiếu thành zero hoặc nâng coverage toàn Team chỉ từ một người.

Fingerprint Thống kê bao gồm coverage theo người; publication outbox giữ luồng Ads/Test hiện hành. Test vẫn đọc Kanban. Đối chiếu tiền đọc cùng phạm vi các snapshot đã công bố nhưng tính độc lập với hàm báo cáo. Không coi kết quả này là đối chiếu toàn Facebook tại cùng một thời điểm.

## Vận hành

Backup trước migration; giữ DB/snapshot. Triển khai đồng bộ backend, worker, Beat và frontend. Có thể quay image trước thay đổi nếu chưa có overlay; nếu đã có overlay, phải giữ reader báo cáo mới đến khi đã lấy/công bố toàn tài khoản mới hơn cho các ngày liên quan, tránh quay giao diện về số cũ. Không xóa overlay hay nguồn để rollback.

UI giữ nguyên bảng chi tiết, thêm hai hành động và một dòng tiến độ. Nút chỉ xuất hiện theo quyền và ngày có thể cập nhật. Đóng dialog không hủy lượt. Thời gian thực tế lưu ở collection; kiểm thử QA không thay nghiệm thu Facebook thật.

## Thu gọn giao diện theo yêu cầu tiếp theo

Chỉ còn một nút Reload trong chi tiết; gọi lượt known hoặc tiếp tục lượt bị dừng/lỗi. Hiển thị phần trăm số nguồn đã công bố và còn lại của lượt đó, không diễn giải thành tỷ lệ số tiền thiếu hay độ phủ toàn Team. Chức năng kiểm tra nguồn thiếu vẫn ở API, không có nút riêng trong dialog. Giữ trạng thái Chưa đủ nguồn ngắn; giải thích đầy đủ nằm trong tooltip.


## Sửa khóa tạm dừng và Reload (04/11/2026)

Yêu cầu tiếp theo: lượt toàn Team đã tạm dừng không được ngăn Reload nhân sự/ngày. Trước sửa, kiểm tra OPEN và unique constraint đều tính paused là chiếm slot; reset ready của lượt cũ cũng chiếm slot tài khoản. Đây là lỗi đã tái hiện bằng PostgreSQL.

Migration 0030 chỉ giữ unique slot cho collecting/ready/blocked. Endpoint Reload được tạo một lượt nhân sự/ngày cạnh lượt paused; lịch tự động và lấy đầy đủ vẫn giữ quy tắc không tự vượt qua paused. Worker chờ lease/request đang dở kết thúc, giữ nguyên cooldown và ràng buộc một reset đang hoạt động trên tài khoản. Reset ready của lượt paused chuyển held, không bỏ payload/checkpoint; resume phục hồi ready sau kiểm tra không có lượt khác hoạt động. GET tiến độ ưu tiên lượt hoạt động rồi tới lượt paused mới nhất.

Tiếp tục lượt cũ không được ghi coverage lùi thời điểm lấy nguồn. Không tự tiếp tục lượt đã dừng khi Reload kết thúc. Rollback migration chỉ khi không còn nhiều collection mở/paused trên cùng connection; không xóa collection để ép rollback.


## Sửa phạm vi nguồn được duyệt 05/11/2026

Thay hành vi known/missing ở trên: cả hai request cũ đều chọn toàn bộ tài khoản đã cấp cho Team, ưu tiên tài khoản từng có nhân sự. Lưu scope_accounts và shared_scope trên collection; không tự phát hiện/cấp tài khoản mới. Cùng người/ngày dùng một collection. Nếu có lượt khác đang chạy, giữ yêu cầu ở waiting, Beat chuyển sang collecting dưới khóa connection sau khi slot trống; không tạo request Meta trùng. Pause waiting không tự tiếp tục.

Snapshot chung account/day được công bố sau đối chiếu nguồn/lưu bằng Decimal; không tạo EmployeeCampaignCoverage mới cho lượt shared_scope. Overlay cũ vẫn đọc tương thích và bị snapshot chung mới hơn thay thế. Tái sử dụng chỉ CampaignCoverage complete, cùng connection/source revision, fetched_at trong 30 phút. Không dùng riêng job complete chưa có coverage làm bằng chứng đủ.

API tiến độ thêm checked, remaining, failed, scope_changed, reconciled. expected cố định theo danh sách item toàn Team của lượt. reconciled chỉ true khi mọi item có bằng chứng công bố hoặc tái sử dụng, scope không đổi và money_check matched. 100% công việc không đồng nghĩa đủ mọi nguồn công ty. UI một Reload, Tạm dừng khi hoạt động và Tiếp tục khi dừng; nhãn chỉ tuyên bố đối chiếu đủ nguồn được cấp khi reconciled.

Không migration, không mở quyền mới, không đổi reader/throttle hoặc công thức. EDU108/109 được bổ sung có xác minh Account ID và quyền đọc, tỷ giá theo Sheet đã đối chiếu. Các nguồn mới khác báo riêng, không tự cấp.


## Phạm vi Reload được duyệt 09/11/2026

Thay quyết định quét toàn Team ngày 05/11: Reload chỉ lấy tài khoản đã biết của đúng Employee UUID và một ngày đang chọn. Cả mode legacy known/missing đều dùng phạm vi này; không có nguồn trả 409 no_known_sources, không tự quét toàn Team. Nguồn đã biết dựa trên campaign lịch sử hoàn chỉnh, giao với tài khoản còn được cấp trong Team. Lịch nền hiện có tiếp tục phát hiện campaign/nguồn mới trong tháng hiện tại; không tự cấp tài khoản ngoài cấu hình.

Collection lưu known_only=true, shared_scope=false. Công bố qua EmployeeCampaignCoverage; người khác giữ số đã công bố. Mỗi nguồn phải đủ trang và đối chiếu bằng Decimal trước khi thay số của nguồn đó; nguồn lỗi giữ bản cũ. Tái sử dụng chỉ snapshot chung cùng revision lấy sau thời điểm bấm Reload. Đủ nguồn đã biết không có nghĩa đã tìm hết nguồn mới.

Lượt nền đang thu thập nhường sau request đang dở, giữ checkpoint và tự tiếp tục sau Reload. Lượt do người dùng tạm dừng không tự chạy lại. Khi triển khai chạy retire_legacy_employee_refreshes (dry-run), rồi --apply để dừng các lượt Reload toàn Team còn mở; không dừng lịch nền, không xóa payload, coverage hoặc số đã công bố.
