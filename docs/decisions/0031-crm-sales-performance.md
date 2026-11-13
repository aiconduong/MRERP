# ADR-0031: Theo dõi bán hàng và hiệu suất Team trên CRM local

- Status: `Accepted`
- Date: `2026-10-08`
- Deciders: Người sở hữu sản phẩm
- Approval: Yêu cầu trực tiếp triển khai kế hoạch hai tab CRM ngày 08/10/2026.

## Quyết định

CRM sở hữu tổng kết/mục tiêu tháng theo Team + Employee + tháng, version và audit. Tổng kết năm chỉ số nhập từ XLSX và do Leader/CEO xác nhận là nguồn xếp hạng. Không suy ra doanh số cá nhân từ giá trị đơn, không tự tính xả tồn/giá vốn/lợi nhuận khi chưa có công thức được duyệt.

Ads được đọc tổng hợp và thứ hạng Team hiện tại, với tham chiếu nhân sự tối thiểu qua API ERP. Quyền này không mở list/detail/export đơn, chi phí, nguồn nhập hoặc liên hệ khách của đồng nghiệp. Leader quản lý Team hiện hành; CEO company; Kế toán chỉ đọc hiệu suất. Sửa mục tiêu có lý do, tháng kết thúc chỉ CEO được sửa. Phiếu KPI ERP và thưởng độc lập.

Mở rộng luồng import transaction/version/mutex hiện có; file 90 ngày, data/audit giữ nguyên. Preview không phát hành dữ liệu. Debug/pilot được bảo toàn; fixture chỉ QA. Không push/deploy hoặc kết nối nguồn bên ngoài.

## Nguồn chịu trách nhiệm

- [Yêu cầu CRM](../product/crm-requirements.md).
- [Contract](../architecture/crm-contract.md), [quyền](../architecture/crm-authorization-matrix.md).
- [Acceptance](../testing/crm-acceptance.md).

## Rollback

Backup CRM trước migration bổ sung. Rollback app giữ bảng/migration và dữ liệu; không reverse migration xóa nghiệp vụ. API/báo cáo cũ giữ contract tương thích.
