# 05 — Vận hành

## Đưa lên máy chủ

`Staging` tự lên dev, `main` xanh tự lên web thật: [lên dev](guides/len-dev.md), [lên web](guides/len-prod.md). Lệnh chạy ở máy: [CLAUDE.md](../CLAUDE.md) mục 5. Biến môi trường và secret: [cấu hình và secret](operations/configuration-and-secrets.md).

## Sao lưu và phục hồi

- **Đề xuất mục tiêu, bắt buộc trước khi tin được:** sao lưu nằm ngoài máy chủ và diễn tập phục hồi; có file sao lưu chưa chứng minh phục hồi được.
- **Đã chốt:** file đính kèm (bảng tin, công việc, tài liệu, tuyển dụng) phải nằm trong sao lưu cùng database; thông báo và file xóa mềm giữ 30 ngày; ứng viên bị từ chối được ẩn danh sau sáu tháng; file nguồn bảng công giữ ba tháng (ADR-0027).
- Sao lưu database CRM trước lần dọn dòng CPQC không còn công bố (ADR-0082).
- **Chưa quyết định:** công cụ, thời gian giữ bản sao lưu, RPO, RTO.

## Khi tích hợp lỗi

Dashboard vẫn hiện nghiệp vụ nội bộ; vùng CRM và ASSETCONTROL dùng snapshot gần nhất kèm thời điểm và cảnh báo cũ. Không báo "đã đồng bộ" khi API chưa xác nhận.

Không viết runbook break-glass trước khi OD-03 được quyết định.

## Quan sát

**Đề xuất mục tiêu:** log có cấu trúc, theo dõi lỗi, uptime, chỉ số tài nguyên, database, queue và độ mới dữ liệu tích hợp. Công cụ cụ thể **Chưa quyết định**.

Tiếp theo: [06 — Kế hoạch](06-ke-hoach-trien-khai.md).
