# ADR-0062 — Đọc báo cáo không chờ công bố nguồn

- Status: `Accepted`
- Date: `2026-11-03`
- Scope: sửa lỗi tải Thống kê trong triển khai ADR-0061; không đổi quyền, dữ liệu hoặc công thức.

## Bằng chứng và quyết định

Quan sát local: publisher giữ WriteLock khi kiểm credential Facebook; bảy truy vấn đọc đợi khóa, lâu nhất 14,86 giây. Đường đọc CPQC, trace, cost-details và ranking chuyển sang PostgreSQL REPEATABLE READ READ ONLY: toàn bộ truy vấn trong một báo cáo nhìn cùng snapshot đã commit, không đợi publisher. Transaction lồng tái sử dụng transaction ngoài; policy preview/commit vẫn giữ WriteLock và khả năng rollback. Không bỏ kiểm quyền nguồn hoặc đối chiếu tiền của publisher.

Frontend chỉ tải lại khi phiên bản freshness đổi sau lần quan sát đầu; bỏ trigger trùng từ số tài khoản công bố của panel. Poll 30 giây/focus giữ nguyên. Không migration.

## Kiểm chứng

71 kiểm thử PostgreSQL qua, gồm writer đang giữ khóa, snapshot nhất quán qua commit khác và chặn write trong snapshot đọc. UI kiểm tra desktop/mobile, panel, pause/resume và bảng cùng dữ liệu. Đo handler trên dữ liệu local: tháng 10 0,567/0,408/0,427 giây; tháng 11 0,093/0,070/0,075 giây. Đây là thời gian handler, không phải thời gian lấy Facebook hoặc tổng tải trình duyệt.
