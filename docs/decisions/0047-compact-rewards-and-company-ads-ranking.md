# ADR-0047: Đổi thưởng gọn và bảng Ads toàn công ty

- Status: `Accepted`
- Date: `2026-10-23`
- Deciders: Người sở hữu sản phẩm MRERP.
- Approval: Yêu cầu trực tiếp `PLEASE IMPLEMENT THIS PLAN` trong task hiện tại.
- Supersedes: Phần quyền catalog và bảng xếp hạng sao trên giao diện của ADR-0020; phạm vi tổng hợp mới bổ sung ADR-0029/0031/0036.

## Quyết định

MRERP giữ hai tab Đổi thưởng và Bảng xếp hạng. Lịch sử sao phân trang, yêu cầu của tôi, cấp sao, hạn mức, quản lý quà và duyệt/trao quà mở từ nút/hộp thoại theo capability. Không xóa ledger, quà, yêu cầu hoặc hạn mức hiện có.

Capability mới `rewards_domain.manage_gift_catalog` được migration cấp riêng cho bundle People HR. CEO/Leader/Staff không có quyền này mặc định. Thêm/sửa/đóng-mở quà phải kiểm quyền tại server. Quyền cấp sao, hạn mức và xử lý đổi thưởng vẫn theo ADR-0020. Không suy quyền từ tên vai trò frontend.

Mọi nhân sự có account/employment hợp lệ và `view_rewards` được xem bảng Ads tổng hợp toàn công ty trong MRERP, kể cả chưa có grant CRM. CRM cung cấp projection riêng, chỉ trả định danh nhân sự, Team và các chỉ số tổng hợp; không mở quyền các API CRM nghiệp vụ, không xuất đơn/PII/raw campaign. MRERP tiếp tục sở hữu Employee/Team; không đọc chéo database.

Giữ nguồn `sheet` / `facebook_sheet` và tháng như Thống kê CRM. Cộng dữ liệu Team theo Employee UUID trước khi phân hạng. Doanh số − CPQC giảm dần hoặc tỷ lệ tổng CPQC/tổng doanh số tăng dần; doanh số 0 đã biết theo quy tắc 0% hiện hành. Thiếu chỉ số cần thiết không xếp hạng, thiếu không chuyển thành 0. Tổng hiện có được xếp tạm tính như CRM; đồng hạng dạng 1/1/2, thứ tự phụ mã nhân sự/UUID. Nhân sự có số liệu ở nhiều Team chỉ có một dòng và giữ tổng đóng góp từng Team. Không lọc chỉ theo grant Ads; loại placeholder HR chưa có cả doanh số lẫn chi phí.

API context xếp hạng riêng dùng cùng cầu nối cookie local ADR-0029; fixed-purpose `rewards_leaderboard`, role `rewards_reader`, không giả role CEO, không chấp nhận context này ở bridge CRM thông thường. Chỉ development/test. Production SSO/service authentication và VPS tiếp tục chưa chốt.

Chuông tự tải lại mỗi 30 giây khi trang hiện, khi focus/visibility thay đổi. Thông báo leave mang UUID và mở detail qua API kiểm scope; lỗi quyền hoặc đơn không tồn tại không mở đơn khác. Thông báo duyệt/từ chối giữ nguyên.

## Giới hạn và vận hành

Test theo mã win để đợt sau. Không tự thưởng sao/tiền theo hạng; mức tiền chưa chốt. CRM lỗi chỉ ảnh hưởng bảng Ads, không khóa Đổi thưởng. API bảng Ads không gọi Meta, chỉ dùng các nguồn đã công bố. Backup trước migration quyền; rollback app giữ schema và dữ liệu. Các endpoint sao cũ giữ tương thích, giao diện mới không dùng bảng hạng sao.

## Nguồn chịu trách nhiệm và kiểm chứng

- [Phase 3 requirements](../product/phase-3-requirements.md), [contract](../architecture/phase-3-contract.md), [quyền](../architecture/phase-3-authorization-matrix.md).
- [CRM contract](../architecture/crm-contract.md), [quyền CRM](../architecture/crm-authorization-matrix.md).
- [Nghiệm thu local](../archive/testing/rewards-compact-qa-20261023.md).
