# Thuật ngữ MRERP

Tài liệu này chuẩn hóa cách dùng từ trong repository. Nó không thay đổi trạng thái quyết định và không thay thế source of truth chuyên sâu.

| Thuật ngữ | Nghĩa trong MRERP |
|---|---|
| Product | Ranh giới nghiệp vụ và data ownership, ví dụ MRERP, MRECRM, ASSETCONTROL |
| Module | Ranh giới workflow/code bên trong một product |
| Deployable | Đơn vị có thể build và triển khai độc lập; không tự động là microservice |
| Modular monolith | Một deployable chính có các module nội bộ và contract rõ |
| Source of truth | Product/tài liệu duy nhất chịu trách nhiệm chính cho một miền dữ liệu/thông tin |
| Snapshot/read model | Bản sao chỉ đọc phục vụ truy vấn; không trở thành nguồn chuẩn |
| Identity Provider (IdP) | Hệ thống sở hữu credential, login, subject và phiên SSO |
| Subject | Định danh người dùng do IdP cấp; được ánh xạ với `employee_uuid` |
| Capability | Quyền cụ thể đối với product hoặc action |
| Data scope | Phạm vi record được phép truy cập: bản thân, team, phòng ban hoặc scope được giao |
| Object rule | Quy tắc dựa trên trạng thái/ownership của một record |
| Field policy | Quy tắc field nào được phép xuất hiện trong payload |
| Deep link | Link điều hướng đến màn hình cụ thể; không tự thân là tích hợp đầy đủ |
| Contract | API/event/schema có version và compatibility rule |
| ADR | Hồ sơ ghi một quyết định kiến trúc và trade-off |
| Vertical slice | Một luồng nhỏ chạy xuyên UI, API, database, authorization, audit và test |
| Fail-closed | Khi thiếu thông tin/quyền hoặc có lỗi kiểm tra thì mặc định từ chối |
| Break-glass | Cơ chế truy cập khẩn cấp có kiểm soát; hiện chưa được quyết định cho ASSETCONTROL |
| MKTLogin | Hệ thống bên ngoài công ty đang dùng để vận hành nhiều tài khoản Marketing trong các môi trường trình duyệt tách biệt; không phải Identity Provider của MRERP |
| Hồ sơ lưu trữ | Hồ sơ ERP của người đã nghỉ chưa từng có hồ sơ: trạng thái Nghỉ việc, không tài khoản, không quyền; chỉ để báo cáo giữ đúng chi phí ([ADR-0102](decisions/0102-new-and-former-staff-in-reports.md)) |
| Mã xóa sổ | Mã nhân sự hoặc mã Ads của người đã nghỉ: giữ nguyên với người đó, không gỡ, không cấp lại ([ADR-0102](decisions/0102-new-and-former-staff-in-reports.md)) |
| MKTLogin resource link | Mapping có định danh giữa một Resource trong ASSETCONTROL và đối tượng thật tương ứng trong MKTLogin; không đồng nghĩa sao chép cookie, session hoặc secret sang MRERP |

Tên product chuẩn trong tài liệu là **MRERP Core**, **MRECRM**, **ASSETCONTROL** và **MREKANBAN**. Tên thư mục/domain triển khai chỉ được chốt qua source of truth hoặc ADR tương ứng.

## Yêu cầu chính thức

**OfficialRequest (Yêu cầu chính thức):** yêu cầu mua, tạm ứng, trình ký hoặc đề xuất; mỗi loại có đường duyệt riêng; thuộc `approval_domain`. **Người giữ quỹ:** người đang giữ quỹ của đơn, là người chi và up bill (riêng Thiết bị do HCNS mua hàng chi, trừ đơn của Sếp duyệt hoặc CEO). **Lần trình:** mỗi lần gửi hoặc gửi lại sau khi bị trả về. **Vị trí phê duyệt:** Trợ lý, Sếp duyệt, HCNS mua hàng, cùng Kế toán thanh toán và Kế toán trưởng của Đổi thưởng, do CEO hoặc Admin gán. Không phải role Kế toán của CRM, cũng không phải chức danh. **Uỷ quyền CEO:** CEO cho một người duyệt bước CEO trong một ngày.

## Đánh giá nhân sự

**PerformanceReview:** phiếu đánh giá một Employee trong một tháng; thuộc performance_domain. **PerformanceKPI:** chỉ tiêu có trọng số và mức hoàn thành do Leader nhập. **PerformanceReviewRevision:** snapshot bất biến khi chốt hoặc mở lại, không phải nguồn Employee/Task mới.

**AttendanceImport:** đợt xem trước/xác nhận bảng công Excel do HR xuất; snapshot kết quả nguồn, không phải kỳ công đã chốt. **AttendanceRecord:** kết quả hiện hành theo Employee/ngày, độc lập công dự kiến.

**RewardGift:** quà cấu hình trong Rewards, có chi phí sao và tồn khả dụng. **RewardRedemption:** yêu cầu đổi quà giữ snapshot tên/chi phí. **TeamStarAllowance:** hạn mức sao Leader được cấp cho Team trong tháng. **Hold/refund:** bút toán giữ/hoàn sao khi đổi quà; không phải điểm thành tích hoặc ngân sách tiền mặt.

**CalendarEvent (Sự kiện lịch):** cuộc họp, buổi phỏng vấn hoặc việc có giờ trong màn Lịch. Sự kiện có người tạo, người tham dự và Loại lịch. Thuộc calendar_domain (ADR-0145). **EventType (Loại lịch):** nhãn màu của sự kiện; chỉ CEO và HR quản lý.

**TaskBoard (Quản lý Task):** màn task theo work.mrecom.vn, thuộc taskboard_domain (ADR-0145). Đây không phải Task của task_domain ("Giao việc & Tiến độ"). **TaskGroup (Nhóm tác vụ):** nhóm do một nhân sự tạo; người tạo là chủ nhóm, các thành viên thấy task của nhóm. **TaskType (Phân loại):** loại task trong một nhóm, có ô tùy chỉnh, cờ "chỉ chủ nhóm tạo" và cờ "cần duyệt".

**Note (Ghi chú):** ghi chú cá nhân trong màn Ghi chú, thuộc notes_domain (ADR-0146). Chỉ chủ và người được chia sẻ (Xem/Sửa) thấy. **NoteFolder (Thư mục ghi chú):** thư mục Cá nhân hoặc Công việc của một người; chia sẻ thư mục là chia sẻ mọi ghi chú trong đó.

**Report (Báo cáo công việc):** báo cáo ngày, tuần hoặc tháng một nhân sự tự viết, thuộc report_domain (ADR-0170). Chỉ người viết và người được chia sẻ thấy. Khác "Báo cáo chi phí" của MRECRM. **Check-in:** sự kiện Lịch bắt buộc lặp, mỗi lần kèm Report của kỳ đó; không phải chấm công.

**Kho chung:** bản gộp số tồn của nhiều POS Pancake do tool tồn kho giữ (ADR-0150). Chỉ để xem và báo tin; số gốc vẫn ở POS, hàng thật ở kho thuê.

**Quy tắc tên camp (Rule):** cách một Team đặt tên camp quảng cáo, gồm các ô Mã Ads, Chữ cố định, Sản phẩm, Ngày, Nhãn (ADR-0167). Chỉ để kiểm tên; không quyết định chi phí thuộc về ai.

**Góp ý (FeedbackIssue):** bài báo lỗi hoặc đề xuất cải thiện web do nhân sự gửi trong `feedback_domain` (ADR-0177), có luồng trạng thái (`pending`, `approved`, `in_progress`, `done`, `rejected`) và luồng bình luận/hành động công khai trong công ty.
