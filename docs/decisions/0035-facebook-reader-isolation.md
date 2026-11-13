# ADR-0035 — Cô lập Facebook reader local

- Status: `Accepted`
- Date: `2026-10-14`
- Approval: Người dùng duyệt kế hoạch cô lập token cũ trong Docker local, không đổi token hoặc quyền tại Meta.

Thay phần credential của ADR-0032/0034: chỉ facebook-reader giữ token Meta cũ. CRM backend/worker không mount secret Meta và không có đường gọi Meta trực tiếp. Reader dùng mTLS với chứng thư riêng cho CRM; chỉ có API nghiệp vụ đọc cố định, không có proxy URL/method/fields tùy ý. Token cần ads_read; quyền granted bổ sung không mở thêm thao tác. Endpoint nhập token của CRM ngừng hoạt động.

CEO cấp tài khoản nguồn cho Team; Leader chọn nguồn đã được cấp; Ads giữ own scope. Hai luồng nguồn CEO và campaign Team đều qua reader. Source revision thay đổi chặn công bố tác vụ cũ. Không ghi AdCost, CPQC hoặc Sheet.

CRM chỉ tham gia mạng internal; reader có đường ra Meta. Reader chạy non-root, read-only filesystem, drop capabilities, không mount Docker socket/source. Chứng thư mTLS local không chốt OD-11/21 production. Người có toàn quyền host/Docker hoặc chiếm reader vẫn có thể vượt ranh giới này; không tuyên bố token đã bị giảm quyền tại Meta.

Triển khai phải chứng minh chặn ghi trên Meta giả, cách ly mạng thực tế, không lộ credential và lấy dữ liệu thật qua reader. Không thử mutation trên Meta thật. Lỗi giữ dữ liệu cũ; rollback không khôi phục mount token vào CRM.

## Bổ sung được duyệt 16/10/2026 — website Lead thử nghiệm

Dịch vụ chỉ đọc nhận lựa chọn metric=website_lead cố định cho Insights, thêm actions ở upstream và chuẩn hóa duy nhất offsite_conversion.fb_pixel_lead thành website_leads. Không mở fields/path/URL tùy ý; không trả raw actions. Dùng action_report_time=impression, use_unified_attribution_setting=true. CRM lưu provenance cùng snapshot, nullable cho lịch sử chưa lấy. Không thay grant/token/mTLS/network isolation. Thử EDU 01/10 trước khi xác nhận tương đương Ladipage.

### Bổ sung CompleteRegistration — 16/10/2026

Theo xác nhận tiếp theo, metric website_registration được thêm vào allow-list cố định; chỉ lấy offsite_conversion.fb_pixel_complete_registration, không cộng complete_registration/omni_complete_registration vì có thể là cùng sự kiện. website_lead giữ tương thích; CRM chọn website_registration cho lượt lấy mới và ghi đúng lead_query.action_type.
