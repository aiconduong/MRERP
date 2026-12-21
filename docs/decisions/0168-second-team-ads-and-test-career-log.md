# ADR-0168: Một người hai Team, Ads + Test và Nhật ký sự nghiệp

- Status: `Accepted`
- Date: `2026-12-18`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: [people-data-contract.md](../architecture/people-data-contract.md), [identity-and-authorization.md](../architecture/identity-and-authorization.md), [crm-contract.md](../architecture/crm-contract.md)
- Related open decision: `Không có`
- Supersedes: `Không có` (mở rộng [ADR-0070](0070-job-titles-and-ads-participation.md), [ADR-0121](0121-ads-code-on-erp-profile.md), [ADR-0129](0129-people-two-views-org-chart.md))
- Superseded by: `Không có`
- Status rationale: `Người dùng 18/12/2026: "1 người có thể ở 2 thị trường", "có người có thể làm cả ads và test", "nhật ký sự nghiệp (từng ở vị trí nào, thị trường nào)"; mockup duyệt cùng ngày ("Duyệt, làm tiếp")`

## Context

- Hồ sơ chỉ ghi được một Team, một thị trường, một vị trí. Thực tế có người chạy hai thị trường và có người vừa Ads vừa Test.
- Chưa có chỗ nào xem một người từng giữ vị trí nào, ở thị trường nào.

## Decision

1. **Team thứ hai.** `team_id` và `market` trên hồ sơ vẫn là Team chính. Bảng `people_domain_extrateam` giữ Team thứ hai kèm thị trường làm ở đó; hai Team có thể cùng thị trường. Chỉ HR/CEO đặt và gỡ, không tự đặt cho mình.
2. Team thứ hai thấy người đó trong danh bạ và sơ đồ (nhãn "Kiêm"), nhưng Leader Team thứ hai **không** sửa hồ sơ, không đặt lại mật khẩu. Tổng công ty vẫn đếm một người.
3. Chấm công, đơn nghỉ, duyệt đơn, tài liệu và bài đăng của Team đi theo **Team chính**.
4. Mã Ads không được trùng với người khác ở cả hai Team. Đổi Team chính sang đúng Team thứ hai thì Team thứ hai tự gỡ; vào BackOffice hoặc không còn Team thì cũng gỡ.
5. **CRM** nhận một dòng cho mỗi (người, Team), kèm thị trường của Team đó. Đơn và chi phí ở Team nào tính cho người đó ở Team ấy. Chi phí Facebook theo Team của tài khoản quảng cáo, từ ngày HR đặt Team thứ hai; ngày trước giữ nguyên. Người đó đọc được cả hai Team.
6. **Ads + Test.** `second_job_title` chỉ nhận cặp một vị trí Ads và Test. HR/CEO và Leader của Team chính sửa được. Quyền tính theo cả hai vị trí. CRM và bảng Ads nhận vị trí Ads. Ở Team chia khối Facebook/Google, người Ads + Test xem cả hai khối, như Test.
7. **Nhật ký sự nghiệp** ở hồ sơ nhân sự và Hồ sơ của tôi. Người đó, Leader của họ (cả Team thứ hai), HR và CEO xem được.
   - Giai đoạn tự ghi dựng lại từ lịch sử đã có (Audit, đổi Team, đổi trạng thái), không lưu lần hai, không sửa được. Nhiều lần đổi trong một ngày là một dòng.
   - Giai đoạn cũ do HR/CEO nhập tay (`people_domain_careerentry`), thêm/sửa/xóa đều có Audit.
   - Không biết ngày bắt đầu thì để trống, không đoán.

## Trade-offs và giới hạn

- Mỗi người một Team thứ hai trên màn hình; bảng chứa được nhiều hơn nếu sau này cần.
- Đơn không rõ Team (bị từ chối, chỉ có mã Ads) vẫn xếp vào Team chính.
- CRM phải lên prod trước ERP: bản CRM cũ chưa hiểu người có hai dòng. Quay lui ERP trước khi quay lui CRM.
- Lịch sử vị trí, thị trường chỉ có từ 09/12/2026 và đổi Team từ 11/11/2026; phần trước đó cần HR nhập.
