# Đo tài nguyên và chuẩn bị VPS — 07/11/2026

## Kết luận cấu hình mua

**Cập nhật sau yêu cầu 100 phiên:** khuyến nghị **8 vCPU, 16 GB RAM, 160 GB SSD/NVMe** theo [benchmark bản sao](../../testing/load100-20261107.md). Mức **4 vCPU/8 GB/120 GB** bên dưới là ước lượng ban đầu từ tải hiện tại, không còn là cấu hình mua cho mục tiêu 100 phiên. Linux LTS, gói nâng RAM/CPU được; backup ở nơi khác. ASSETCONTROL và Kanban giữ deployment hiện tại. Không phải phê duyệt Identity, mua VPS hay triển khai Internet. Chưa chọn nhà cung cấp hoặc giá.

## Số đo

Sáu mẫu Docker stats từ 08:30:40 đến 08:31:31 giờ Việt Nam, 15 container ERP/CRM (bao gồm reader, webhook, tunnel và proxy local). Loại QA, JD trial và product khác. Không tạo tải giả hoặc lấy lại Meta. File raw local: `outputs/vps-preparation/resource-samples.json`.

| Chỉ số | Đo được |
|---|---|
| RAM tổng nhỏ nhất/lớn nhất | 1.688 / 1.735 GiB |
| CPU tổng theo mẫu | 3.67–74.87% của một CPU, tức 0.037–0.749 core |
| ERP worker mẫu cuối | 705.8 MiB, 13 PID; chưa giới hạn concurrency theo VPS |
| Database ERP | 19,872,791 byte, khoảng 18.95 MiB |
| Database CRM | 147,332,119 byte, khoảng 140.51 MiB |
| Media ERP / CRM (allocated) | 48 / 84 KiB |
| JD tĩnh | 8,380 KiB |
| Image ERP / CRM / frontend | 340,521,884 / 339,887,818 / 603,776,571 byte; chưa khử shared layers |

Docker Desktop có 12 CPU và 7.632 GiB RAM được cấp. Toàn Docker gồm nhiều dự án có 29.6 GB build cache và 12.58 GB images; không tính tất cả vào dữ liệu ERP và không chuyển chúng lên VPS. Không dùng BlockIO tích lũy làm tốc độ I/O.

Giới hạn bằng chứng: mẫu ngắn khi hệ thống đang hoạt động, chưa phải giờ cao điểm/benchmark đồng thời/chu kỳ đêm/kiểm thử production IdP. Không suy rằng VPS chỉ cần 2 GB hoặc CPU luôn thấp. Chưa đo chi phí backup dưới tải, tăng trưởng dài hạn hoặc session nhiều người. Phải đo tiếp trên staging trước nghiệm thu.

## Dự phòng và ngưỡng xem xét nâng cấp

Ngân sách dự tính, không phải số đo: ứng dụng/database/worker 3 GB; Identity 1.5 GB; OS/proxy/giám sát 1 GB; backup và dao động 1 GB; dự phòng 1.5 GB. Tổng 8 GB. Concurrency ERP/CRM khởi đầu 2 mỗi worker và kiểm tra lại hàng đợi; không lấy 12 CPU máy local làm mặc định VPS.

120 GB đĩa dành cho OS, image phát hành/rollback, database/WAL, media, log có xoay vòng và vùng backup tạm. Chưa có bằng chứng cần 200 GB. Backup ngoài VPS được tính riêng. Build image ngoài VPS để tránh cạnh tranh tài nguyên với người dùng.

Ngưỡng đề xuất cần nghiệm thu sau triển khai: RAM sử dụng trên 75% kéo dài 15 phút hoặc OOM/swap thường xuyên → xem xét 16 GB; CPU trên 70% tổng 4 core kéo dài cùng queue tăng → tối ưu hoặc nâng CPU; đĩa dùng 70% → dọn image theo retention và đánh giá nâng dung lượng. Alert phải phân biệt máy bận hợp lệ với job bị kẹt.

## Bản chuẩn bị và chốt production

Xem [gói candidate](../../../ops/vps/README.md). Bản này không sửa Compose local, database, lịch Meta hay cấu hình Webcake. Chưa deploy production và không bỏ guard đăng nhập. ERP OIDC hiện local-only; CRM cấm mọi môi trường ngoài development/test. Frontend đang có middleware JD cần chuyển đầy đủ, không thể chỉ copy dist rồi tuyên bố hoàn tất.

Giữ OD-01/09/11/15/19/21 mở theo [open decisions](../../decisions/open-decisions.md); đề xuất tiếp tục database ERP/CRM riêng như hiện tại, một VPS mới, không đưa ASSETCONTROL vào máy này. Các lựa chọn proxy, IdP và service authentication cần ADR trước khi kích hoạt production.

## Checklist bảo toàn và chuyển đổi

- Chốt release từ code hiện hành, bao gồm thay đổi chưa commit; build/test và ghi digest. Không chỉ checkout HEAD rồi bỏ mất code đang dùng.
- Kiểm kê database ERP/CRM, migration version, media, JD registry, `.secrets` Facebook Reader/TLS/designation, cấu hình Webcake/khóa connection/blacklist/Team, ranking/automation/kanban và secret mã hóa. Chỉ sao lưu mã hóa có kiểm soát, không Git/log.
- Giữ Employee/Team UUID, account mapping, quyền, lịch, đơn/receipt/ledger, snapshot/coverage, phân loại test và checkpoint. Không đổi phép tính CPQC/doanh số hoặc cộng lại baseline trong lần chuyển.
- Restore thử vào project/volume riêng, worker/scheduler tắt, chặn gọi Meta/Webcake từ bản thử. Đối chiếu row counts, tổng từng người/ngày, trạng thái quyền và checksum media.
- Chọn cửa sổ chuyển; chặn ghi, dừng phát job mới, drain/đánh dấu job đang dở theo trạng thái bền vững; không replay nguyên Redis queue một cách mù quáng. Backup nhất quán cuối cùng và restore.
- Chuẩn bị Webcake endpoint HTTPS cố định, lưu receipt bền vững trước ACK. Lập bảng mọi kết nối/page phải đổi URL; giữ đường nhận cũ chuyển tiếp có chống trùng trong cửa sổ chuyển hoặc có cơ chế lưu chuyển tiếp đã kiểm thử. Không giả định nhà cung cấp chắc chắn retry; đối soát đơn khoảng chuyển qua API nguồn khi được hỗ trợ.
- Chỉ bật scheduler/worker VPS sau khi local đã dừng; giữ policy Facebook tháng hiện tại, snapshot cũ và tiến độ lấy. Polling Webcake đang dừng phải tiếp tục dừng, không vô tình bật qua profile.
- Theo dõi ít nhất một lượt đêm, kiểm tra đơn mới, ranking và file; thử reboot VPS và restore backup ngoài VPS.
- Rollback trước mở ghi: trả lại hệ thống cũ. Sau khi VPS nhận ghi: lưu và chuyển ngược dữ liệu mới có kiểm chứng trước quay lại; không chỉ đổi DNS hoặc restore backup cũ.

Tham khảo: [Docker giới hạn tài nguyên](https://docs.docker.com/engine/containers/resource_constraints/), [Compose production](https://docs.docker.com/compose/how-tos/production/).
