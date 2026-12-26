# 02 — Yêu cầu sản phẩm

**Cập nhật được duyệt 01/10/2026:** ưu tiên [Tuyển dụng công khai và đánh giá KPI](product/hr-expansion-requirements.md) trước MKTLogin theo ADR-0017/0018. Quyền Leader với CV/pipeline và quy trình draft → gửi duyệt thay thế baseline tuyển dụng cũ ở phần bên dưới. Các phần khác giữ trạng thái riêng.

Tài liệu này giúp người sở hữu sản phẩm hiểu hệ thống cần làm được gì. Chi tiết module và policy nghiệp vụ được quản lý tại [Yêu cầu nghiệp vụ chuyên sâu](product/business-requirements.md); điều kiện đạt/không đạt nằm tại [04 — Tiêu chí nghiệm thu](04-tieu-chi-nghiem-thu.md).

## Trải nghiệm chung

**Đã chốt.**

- Mọi nhân sự bắt đầu ngày làm việc từ MRERP.
- Dashboard hiển thị công việc, thông báo và thông tin cá nhân hóa.
- Người dùng chuyển sang product được cấp quyền mà không phải nhập lại mật khẩu.
- Người dùng chỉ nhận record và field cần thiết cho công việc.

## Các nhóm nghiệp vụ MRERP

**Đã chốt về miền nghiệp vụ; chi tiết workflow/policy triển khai theo phase.** MRERP cần hỗ trợ:

- Dashboard/Tổng quan.
- Nhân sự và cơ cấu tổ chức.
- Nghỉ phép và chấm công.
- Phê duyệt theo từng loại yêu cầu.
- Task với List, Calendar và view cơ bản.
- Ghi nhận văn hóa và Rewards.
- Tuyển dụng.
- Tài liệu nội bộ.
- Lương cá nhân theo policy được duyệt.
- Báo cáo từ read model được phép.
- Admin Panel và cài đặt cá nhân.

**Đề xuất mục tiêu.** Tuyển dụng có thể nằm dưới nhóm điều hướng Nhân sự nhưng là code module riêng.

People/HR Foundation là slice nghiệp vụ đầu tiên của Phase 1. Cấu hình MRE dùng cơ cấu phẳng `CEO → Team → Employee`; slice gồm Employee, Team, employment status, Leader–Team, list/detail, authorization, audit và test. Không có tầng Phòng ban trong cơ cấu hiện tại.

**Đã chốt ngày 29/08/2026.** Leave/Attendance baseline gồm nhân sự gửi đơn, Leader duyệt theo Team và HR xem bảng công; công thức lương chưa thuộc phạm vi. Sau đó Task được mở lại cùng Tổng quan và Bảng tin theo [yêu cầu ba module](product/dashboard-feed-task-requirements.md).

**Đã chốt cục bộ cho Phase 3.** Recruitment gồm request một cấp, pipeline và chuyển ứng viên đã tuyển thành Employee `Thử việc`; Documents có audience/ACL/version/retention; Recognition tách khỏi Star ledger; người dùng chỉ được tắt notification xã hội. Contract chi tiết nằm tại [Yêu cầu Phase 3](product/phase-3-requirements.md). Reward catalog/redemption được chốt qua [ADR-0020](decisions/0020-stars-redemption-and-recognition.md); ngân sách tiền mặt CEO hoãn và object storage production vẫn **Chưa quyết định**.

## CRM

**Đã chốt về nguyên tắc.** Sales, Marketing/Ads và Kế toán có thể cùng dùng CRM nhưng không mặc nhiên nhận cùng payload. Server CRM phải áp dụng capability, scope và field policy.

**Chưa quyết định.** Ma trận field cụ thể cho từng nhóm.

## Task và Kanban

**Đã chốt.** MRERP sở hữu Task dài hạn. MREKANBAN không được tạo nguồn Task cạnh tranh; nó tham chiếu `task_uuid` và có thể quản lý cấu hình view chuyên sâu.

**Đã chốt trong phạm vi Task Phase 1.** Captain có permission nền như Staff; Leader có Team scope; ban đầu không có user Manager; CEO có company scope nhưng hành động vẫn cần capability. Scope Manager tương lai phải thiết kế lại vì MRE không có tầng Department. Luồng chi tiết nằm tại [ma trận phân quyền Task](architecture/task-authorization-matrix.md).

**Đã chốt qua ADR-0011.** Staff/HR đọc Task mình tạo hoặc được giao; Leader thêm Team đang lãnh đạo; CEO company scope. **Không làm trong phạm vi hiện tại:** hủy/xóa Task.

**Chưa quyết định.** MREKANBAN sẽ được retire hay tiếp tục làm client/view chuyên sâu.

**Đã chốt qua [ADR-0145](decisions/0145-calendar-and-taskboard-from-work-mrecom.md) (07/12/2026).** Thêm hai màn "Lịch" và "Quản lý Task", chép giao diện và quyền của work.mrecom.vn.
- Ai cũng tạo task hoặc sự kiện và giao hoặc mời bất kỳ nhân sự nào.
- Mỗi người chỉ thấy cái mình tạo, được giao hoặc được mời. Thành viên nhóm tác vụ thấy task của nhóm.
- Admin của Lịch là CEO và HR. Admin của Task chỉ là CEO.

Màn "Giao việc & Tiến độ" giữ luật cũ ở trên.

**Đã chốt qua [ADR-0146](decisions/0146-notes-from-work-mrecom.md) (08/12/2026).** Thêm màn "Ghi chú" chép từ work.mrecom.vn. Ghi chú và thư mục là của riêng người tạo (kể cả với CEO, HR); chủ chia sẻ ghi chú hoặc thư mục cho từng người với quyền Xem hoặc Sửa. Chưa có chia sẻ công khai cho người ngoài.

**Đã chốt qua [ADR-0170](decisions/0170-work-reports.md) (19/12/2026).** Thêm màn "Báo cáo" (ngày, tuần, tháng) cho mọi nhân sự: danh sách việc tích được và lặp lại được, kế hoạch, vấn đề và tối đa 5 tệp, mỗi kỳ một báo cáo. Báo cáo mới tự có việc lặp, việc chưa xong và kế hoạch của kỳ trước. Người viết chọn người, Team hoặc toàn công ty được đọc; chưa chia sẻ thì Leader, HCNS và CEO cũng không thấy. Lịch có loại "Check-in" bắt buộc lặp theo ngày, tuần hoặc tháng; mỗi lần lặp, người tham dự gửi báo cáo của kỳ đó cho người tạo.

**Đã chốt qua [ADR-0152](decisions/0152-documents-from-work-mrecom-drop-task-screen.md) (15/12/2026).** Bỏ màn "Giao việc & Tiến độ" khỏi giao diện (dùng "Quản lý Task"). Màn "Tài liệu" thay bằng bản của work.mrecom.vn: soạn văn bản hoặc nhúng Google Sheet, thư mục, danh mục, chia sẻ cho người (Xem/Sửa) hoặc Team (Xem), công khai toàn công ty, lưu trữ. Tuyển dụng vẫn chọn JD ở kho tài liệu cũ.

## ASSETCONTROL

**Đã chốt.** Hiện chỉ CEO và Leader được cấp quyền. ASSETCONTROL tự kiểm tra quyền ở server và không gửi nội dung Vault sang MRERP.

**Đã chốt qua ADR-0014.** ASSETCONTROL phải tiến tới quản lý một liên kết thật giữa resource của mình và resource tương ứng trong MKTLogin qua API. Không clone đầy đủ chức năng MKTLogin và không đưa MKT City vào phạm vi hiện tại.

**Chưa quyết định.** Đối tượng khác có được truy cập trong tương lai hay không.

**Chưa quyết định.** Resource nào được liên kết, thao tác nào được gửi sang MKTLogin, cách xác thực API, đồng bộ/đối soát và xử lý lỗi cụ thể.

## Những policy chưa được phép tự chọn

- Ranh giới Captain/Leader/Manager ngoài policy Task Phase 1.
- Người được vào Admin Panel ngoài phạm vi đã duyệt; quản trị Rewards theo ADR-0020.
- Field matrix CRM.
- Công thức lương, chấm công, phép và reward policy ngoài ADR-0020.
- Cơ cấu/capability chính thức của MRE.

## Đọc sâu hơn

- [Yêu cầu nghiệp vụ chi tiết](product/business-requirements.md)
- [Identity và phân quyền](architecture/identity-and-authorization.md)
- [Open decisions](decisions/open-decisions.md)
- [Yêu cầu Phase 3](product/phase-3-requirements.md)

Tiếp theo: [03 — Thiết kế kỹ thuật](03-thiet-ke-ky-thuat.md).

Nhập bảng chấm công Excel được **Đã chốt** riêng qua [yêu cầu Leave/Attendance](product/leave-attendance-requirements.md#6-nhập-bảng-công-hr-từ-excel); chưa kết nối thiết bị.

## Yêu cầu chính thức — 19/11/2026

Đã hiện thực theo [ADR-0093](decisions/0093-official-request-approval.md): mục "Yêu cầu" trong menu ERP, form theo loại, luồng Leader → Thủ quỹ → CEO → Kế toán trưởng, mỗi người quyết một lần, từ chối thì trình lại hoặc huỷ, nhắc mỗi 2 giờ làm việc, Lưu trữ cho nhóm tài chính. Nguồn chuẩn: [yêu cầu](product/approval-requirements.md), [contract](architecture/approval-contract.md). WhatsApp (OD-30) và kho ASSETCONTROL (OD-32) để giai đoạn sau.

## MRECRM local — 07/10/2026

Phạm vi mới theo [ADR-0029](decisions/0029-crm-local-orders-ads-cod.md): đơn hàng, chi phí/báo cáo và đối soát COD qua XLSX. Backend/database/quyền riêng, cầu nối phiên chỉ local. Đã hiện thực, chờ nghiệm thu nghiệp vụ; không nâng trạng thái production. Nguồn chuẩn: [yêu cầu](product/crm-requirements.md), [contract](architecture/crm-contract.md), [acceptance](testing/crm-acceptance.md), [vận hành](operations/crm-local.md).

## CRM Theo dõi bán hàng và hiệu suất — 08/10/2026

Đã hiện thực và kiểm chứng local theo [ADR-0031](decisions/0031-crm-sales-performance.md): hai tab Thống kê, tổng kết tháng do Leader xác nhận và mục tiêu/xếp hạng trong một Team. Ads xem tổng hợp Team, quyền chi tiết đồng nghiệp giữ nguyên. Chưa tự tính xả tồn/lợi nhuận hoặc liên kết KPI/thưởng. Nguồn chuẩn: [yêu cầu CRM](product/crm-requirements.md), [contract](architecture/crm-contract.md), [acceptance](testing/crm-acceptance.md), [hướng dẫn](operations/crm-local.md) và [bằng chứng QA](archive/testing/crm-performance-qa-20261008.md). Chờ Leader nghiệm thu nghiệp vụ.
