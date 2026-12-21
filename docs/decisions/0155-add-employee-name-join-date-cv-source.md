# ADR-0155: Thêm nhân sự có họ tên, ngày nhận việc, link CV, nguồn tuyển và chọn trạng thái

- Status: `Accepted`
- Date: `2026-12-15`
- Deciders: Người dùng, 15/12/2026: "thêm ngày nhận việc, link cv, và nguồn tuyển dụng ( cho chọn giữa facebook, gmail... ) nhưng chỉ bắt buộc mã nhân sự + tên nhân sự để tạo tài khoản, ngoài ra trạng thái thử việc giờ cho free choice".
- Related source of truth: [Yêu cầu mở rộng HR](../product/hr-expansion-requirements.md)
- Related open decision: `Không có`
- Supersedes: luật "Employee luôn được tạo ở trạng thái Thử việc" khi HR thêm nhân sự.
- Superseded by: `Không có`
- Status rationale: Người dùng yêu cầu trực tiếp. Chỉ thêm cột có giá trị mặc định, không đổi quyền.

## Decision

1. Form "Thêm nhân sự" (tab Nhân sự mới) chỉ bắt buộc **Mã nhân sự** và **Họ tên**.
2. Các ô không bắt buộc:
   - Ngày nhận việc: ghi vào ngày vào làm của hồ sơ.
   - Trạng thái: Thử việc (mặc định), Chính thức, Tạm nghỉ. Nghỉ việc vẫn đi qua tab "Hồ sơ đã nghỉ (lưu trữ)".
   - Nguồn tuyển dụng: chọn trong danh mục Facebook, Gmail, Zalo, TopCV, VietnamWorks, LinkedIn, Trang tuyển dụng MRE, Người quen giới thiệu, Khác.
   - Link CV: chỉ nhận link http(s), tối đa 500 ký tự.
3. Danh mục nguồn tuyển nằm một chỗ ở máy chủ (`people_domain/hire_sources.ts`). Form đọc danh mục qua `GET people/employees/hire-sources/`, nên thêm nguồn mới không phải sửa giao diện.
4. Link CV và nguồn tuyển chỉ người xem được hồ sơ HR thấy và sửa (HR/CEO), ở mục "Hồ sơ HR". Staff và Leader không nhận hai trường này.
5. Audit ghi nguồn tuyển và trạng thái; link CV chỉ ghi "có/đã đổi", không ghi nội dung.

## Consequences

- Bảng `people_domain_employee` thêm `cv_url` và `hire_source` (`schema/erp-hire-details.sql`, chạy một lần trên `mrerp_node`).
- Máy chủ: `EmployeeCreateSerializer`, `create_probation_employee`, `EmployeeUpdateSerializer`, `EmployeeHRSerializer`. Frontend: `CreateEmployeeModal`, `EmployeeDrawer`.
- Ngày nhận việc lúc thêm được phép ở tương lai (người hẹn vào làm sau); sửa ở hồ sơ vẫn giữ luật cũ.
- Quay lui: đổi lại image backend và frontend trước; hai cột mới để nguyên không ảnh hưởng.
