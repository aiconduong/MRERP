# Campaign Facebook local

Theo [campaign contract](../architecture/facebook-campaigns-contract.md) và [ADR-0035](../decisions/0035-facebook-reader-isolation.md).

1. Vào `/crm/ads?tab=campaigns`, chọn Team. Leader chỉ Team quản lý; nhân sự chỉ dữ liệu của mình.
2. Panel **Kết nối Facebook** đóng mặc định, không còn ô token. CEO nhập các Account ID cụ thể để cấp nguồn. Reader kiểm tra chúng thuộc token hiện có; không tự cấp tất cả tài khoản. Leader chọn nguồn đã được cấp.
3. Chọn tài khoản và kỳ tối đa 31 ngày, bấm **Reset trạng thái**. Nhiều tài khoản lấy riêng; kiểm tra mức bao phủ tại **Nguồn và thời điểm lấy**.
4. Giữ trang mở để công bố sau khi worker lấy xong. Tải lại tiếp tục kiểm tra tác vụ bằng phiên ERP hiện tại; phiên/quyền không hợp lệ không được công bố.
5. Đối chiếu campaign/ngày trên Ads Manager cùng tài khoản, tiền tệ và múi giờ. Tổng nguồn chưa phải CPQC. Chưa đủ nguồn không được hiểu là tổng đầy đủ Team.

## Lỗi và khôi phục

- Reader/token/quyền lỗi: giữ bản thành công trước; không fallback. Credential chỉ cập nhật ngoài CRM theo [hướng dẫn vận hành reader](facebook-source-local.md).
- Quá hạn: thử kỳ nhỏ hơn. Snapshot thay thế coverage, không cộng dồn nhiều lần reset.
- Campaign chưa nhận diện chỉ CEO xem; sửa tên tại Ads Manager rồi reset. App không sửa quảng cáo hoặc chuyển người. Lịch sử nhận diện giữ theo contract.
- Thay credential/revision: CEO xác minh lại nguồn trước tác vụ mới; tác vụ revision cũ bị chặn công bố.

Backup private trước migration; giữ nguyên Sheet/AdCost/debug/pilot. Rollback chỉ dừng lấy mới, không phục hồi đường CRM giữ token. Bằng chứng tại [QA reader](../archive/testing/facebook-reader-qa-20261014.md).

## Lịch chọn lọc bảy mốc

Theo [ADR-0061](../decisions/0061-selective-cpqc-five-slots.md), Thống kê → Chi tiết đồng bộ → Lịch chạy có 03:00/07:30/08:00/09:00/10:00/11:00/13:30/14:00/15:00/16:00/17:00/20:00/23:50 giờ Việt Nam (cập nhật 19/11/2026). EDU bật trước, không thay lịch Team khác. Lịch chạy không cần trình duyệt, nhưng Docker/worker/Beat phải hoạt động. Panel nguồn phân biệt đã kiểm tra hôm nay với bản mới ở mốc gần nhất. Đối chiếu tiền kiểm tra kỳ đang xem từ snapshot; lấy đầy đủ kỳ này là tác vụ đọc nguồn, vẫn tuân thủ hạn mức.

Mỗi lượt hoàn tất lưu telemetry và kết quả đối chiếu. Thời gian nguồn gồm giao tiếp reader; số request là CRM gọi reader, chưa phải tổng request Meta nội bộ. Chưa đủ ba ngày/15 mốc không kết luận nhanh hơn. Đợt dừng/lỗi không được tính như hoàn tất. Lượt legacy đang chạy nhường tại ranh giới tài khoản an toàn; giữ ready payload ở trạng thái held, chạy lượt ưu tiên rồi tiếp tục. Không hủy checkpoint hoặc cho snapshot cũ ghi đè coverage mới hơn. Lượt người dùng đã tạm dừng không tự tiếp tục.

Rollback: tắt lịch bằng API có version, giữ snapshot, chạy image before-selective tương ứng. Migration additive có thể giữ khi rollback code; không reset DB. Trước deploy lưu dump CRM/ERP và image đang chạy. Nếu đợt selective còn mở, tạm dừng trước rollback để code cũ không tự công bố theo đường cũ.

## Reload nhân sự/ngày — phạm vi nguồn (05/11/2026)

Theo [ADR-0067](../decisions/0067-employee-day-cpqc-refresh.md), Reload ưu tiên tài khoản từng có campaign của nhân sự rồi kiểm tra toàn bộ tài khoản Team đã được cấp. Không tự cấp tài khoản mới nhìn thấy trong Facebook. Khi thiếu nguồn, đối chiếu Account ID giữa Facebook, reader, cấu hình Team và policy trước khi bổ sung qua cấu hình hiện có.

- `expected` cố định theo cấu hình lúc tạo lượt; `checked`, `remaining`, `failed`, `scope_changed` và `reconciled` phân biệt tiến độ với đủ nguồn. Cấu hình đổi giữa lượt không được tuyên bố đã đối chiếu đủ.
- Snapshot chung đã hoàn chỉnh, cùng revision và source revision, được lấy trong 30 phút có thể tái sử dụng. Nguồn lỗi không biến thành số 0; snapshot mới thay thế nguồn cũ, không cộng dồn.
- Reload đang chờ lượt khác không giữ slot thu thập. Tạm dừng giữ checkpoint; request đang chạy cần hoàn tất trước khi reader nhường. Lượt do người dùng tạm dừng không tự tiếp tục.
- Chỉ nghiệm thu khi đối chiếu tiền đạt và không còn nguồn thiếu trong phạm vi đã cấp. Thống kê, chi tiết và Ads phải dùng cùng phạm vi snapshot. So với Sheet phải ghi thời điểm nguồn, không sửa tiền để ép khớp một bản Sheet cũ.
- Ghi bằng chứng thực tế vào thư mục private/ignored: danh sách Account ID, snapshot, campaign chênh lệch, thời gian lấy/chờ/công bố. Không đưa token hay dữ liệu kinh doanh thật vào fixture hoặc tài liệu Git.


## Phạm vi Reload được duyệt 09/11/2026

Thay quyết định quét toàn Team ngày 05/11: Reload chỉ lấy tài khoản đã biết của đúng Employee UUID và một ngày đang chọn. Cả mode legacy known/missing đều dùng phạm vi này; không có nguồn trả 409 no_known_sources, không tự quét toàn Team. Nguồn đã biết dựa trên campaign lịch sử hoàn chỉnh, giao với tài khoản còn được cấp trong Team. Lịch nền hiện có tiếp tục phát hiện campaign/nguồn mới trong tháng hiện tại; không tự cấp tài khoản ngoài cấu hình.

Collection lưu known_only=true, shared_scope=false. Công bố qua EmployeeCampaignCoverage; người khác giữ số đã công bố. Mỗi nguồn phải đủ trang và đối chiếu bằng Decimal trước khi thay số của nguồn đó; nguồn lỗi giữ bản cũ. Tái sử dụng chỉ snapshot chung cùng revision lấy sau thời điểm bấm Reload. Đủ nguồn đã biết không có nghĩa đã tìm hết nguồn mới.

Lượt nền đang thu thập nhường sau request đang dở, giữ checkpoint và tự tiếp tục sau Reload. Lượt do người dùng tạm dừng không tự chạy lại. Khi triển khai chạy retire_legacy_employee_refreshes (dry-run), rồi --apply để dừng các lượt Reload toàn Team còn mở; không dừng lịch nền, không xóa payload, coverage hoặc số đã công bố.
