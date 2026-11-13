# ADR-0033: Báo cáo từ dữ liệu Sheet đã xử lý

- Status: `Accepted`
- Date: `2026-10-13`
- Approval: Người sở hữu sản phẩm yêu cầu triển khai kế hoạch nhập TSV trong task hiện tại.

## Quyết định

MRECRM sở hữu bản nhập `sheet_metrics` và phiên bản công bố Team/ngày riêng. CEO/Kế toán có CRM grant dán ba cột ngày, mã nhân sự, tiền cho nguồn đơn và CPQC. Preview không công bố; xác nhận thay thế nguyên phạm vi của cả hai nguồn, transaction và optimistic version. Không tạo Order/AdCost hay sửa hiệu suất tháng.

Số đơn là số dòng; doanh số và CPQC cộng Decimal từ giá trị đã dán. Không nhân lại tỷ giá/hệ số, không tự loại trùng. Nguồn thiếu không thành 0; chỉ xác nhận đầy đủ hoặc không phát sinh mới có các ngày 0. Tỷ lệ tổng tiền, mẫu số 0 trong phạm vi đầy đủ trả 0%. Khớp mã ERP hoặc ánh xạ tường minh, lưu Team nghiệp vụ và tên/mã snapshot. Raw rows private 90 ngày; tổng/audit độc lập. Không lấy dữ liệu khách.

`reports/?report_source=sheet` tách nguồn khỏi bộ lọc nguồn đơn `source` hiện hữu; mặc định CRM không đổi. Aggregate dùng Team + Employee + ngày. Leader/Ads chỉ đọc aggregate trong scope Team hiện hành; nguồn nhập chỉ CEO/Kế toán. Dữ liệu lịch sử không đổi theo cơ cấu hiện hành.

## Triển khai và rollback

Migration chỉ bổ sung, backup trước migration local; QA riêng, không dữ liệu thật trong fixture. Rollback code giữ bảng và dữ liệu. Giữ bố cục báo cáo. Không Google connector, Meta call, Apps Script hoặc deploy công khai.

## Nguồn chịu trách nhiệm

- [Yêu cầu](../product/crm-requirements.md), [contract](../architecture/crm-contract.md).
- [Quyền](../architecture/crm-authorization-matrix.md), [acceptance](../testing/crm-acceptance.md).


## Nhập theo nhân sự — cập nhật được duyệt 13/10/2026

**Đã chốt theo yêu cầu tiếp tục nâng cấp:** mặc định chọn Team và một nhân sự ERP trước khi nhập. Nguồn chi phí gồm Ngày/CPQC; nguồn đơn gồm Ngày/Doanh số, mỗi dòng là một đơn. Nhận TSV dán hoặc file XLSX/CSV/TSV hai cột theo mẫu, không chạy công thức. Có thể chỉ cập nhật một nguồn. Nguồn không chọn và nhân sự khác được giữ nguyên; ngày không phát sinh chỉ thành 0 trong nguồn/người/kỳ đã xác nhận. Chưa nhập giữ null, tỷ lệ chỉ có khi đủ cả doanh số và CPQC.

API sheet_metrics bổ sung employee_uuid và sources (orders/costs), orders_file/costs_file tùy chọn. Nếu có employee_uuid, server kiểm nhân sự thuộc Team hiện hành; không cần mapping/mã trong dữ liệu. Không truyền employee_uuid giữ luồng nhập Team cũ. Preview lưu phạm vi, nguồn, baseline; commit atomic merge người/nguồn, kiểm xung đột Team/ngày và lý do thay thế. Metadata nguồn/ngày giữ phiên bản riêng từng nguồn; dòng raw private 90 ngày như trước. Không thay Order/AdCost, quyền hoặc bố cục bảng.

Acceptance bổ sung: chi phí trước rồi đơn; nhập lại chi phí không đổi đơn/người khác; null khác 0; sai Team/UUID; file công thức/cột thừa/sai ngày; preview cũ conflict; lịch sử phục hồi đúng phạm vi; desktop/mobile. Local, không seed dữ liệu đang dùng.
