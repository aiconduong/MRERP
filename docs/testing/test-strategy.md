# Test strategy

Tài liệu này chịu trách nhiệm chính về chiến lược kiểm thử kỹ thuật. Điều kiện đạt/không đạt cấp sản phẩm nằm tại [04 — Tiêu chí nghiệm thu](../04-tieu-chi-nghiem-thu.md).

## 2. Các lớp kiểm thử

- Unit test cho policy, service/use case và logic thuần.
- API test cho contract, validation và authorization.
- Integration test cho database, queue và adapter trong phạm vi kiểm soát.
- Contract test giữa MRERP, CRM, ASSETCONTROL và MREKANBAN; adapter ASSETCONTROL–MKTLogin phải có contract test khi OD-27 được duyệt và tích hợp được làm.
- E2E cho các luồng nghiệp vụ quan trọng.
- Migration/rollback test khi thay đổi dữ liệu hoặc identity mapping.
- Load/resilience test cho CRM worker, Dashboard snapshot và integration failure.

## 3. Authorization test bắt buộc

**Đã chốt.** Mỗi endpoint nhạy cảm tối thiểu phải có:

- Allowed.
- Denied do thiếu capability.
- Denied do ngoài scope.
- Field redaction hoặc absence.
- Denied khi account khóa hoặc employment kết thúc.

Thêm object-state/ownership test khi endpoint có object rule. Không tin role, team, owner hoặc capability từ client.

## 4. Contract và data ownership

Test phải chứng minh:

- UUID/mapping ổn định.
- Product không đọc database chéo.
- Snapshot không trở thành nguồn chuẩn.
- Contract version tương thích theo policy được duyệt.
- Payload không chứa field hoặc secret ngoài quyền.

## 5. Resilience

Các test cần có khi module tương ứng xuất hiện:

- CRM lỗi nhưng Dashboard vẫn tải snapshot.
- Snapshot hiển thị timestamp/stale state.
- Worker retry có giới hạn và không xử lý trùng.
- Queue backlog/resource limit không kéo sập MRERP.
- Backup có thể restore thành môi trường chạy được.

Ngưỡng timeout, retry, stale, RPO/RTO và tải mục tiêu vẫn **Chưa quyết định**.

## 6. Bằng chứng nghiệm thu

- Lệnh test và kết quả.
- Dữ liệu test không chứa dữ liệu production.
- Thay đổi contract khi payload đổi; SQL và cách quay lại.
- Ma trận quyền cho phần đã làm.
- Bằng chứng tải hoặc phục hồi khi thay đổi có rủi ro đó.

Điều kiện nhận story ở [06](../06-ke-hoach-trien-khai.md); không thay [04](../04-tieu-chi-nghiem-thu.md).

## 7. Lệnh

Lệnh chạy ở máy và kiểm tra tự động trên GitHub: [CLAUDE.md](../../CLAUDE.md) mục 5. Lệnh Django chỉ dành cho bản cũ.
