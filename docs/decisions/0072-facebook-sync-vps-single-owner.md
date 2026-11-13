# ADR-0072 — Một nơi chạy đồng bộ Facebook trên VPS

- Status: `Accepted`
- Date: `2026-11-10`
- Approval: Người dùng yêu cầu triển khai đồng bộ Facebook trên VPS, không chạy trùng local, giữ dữ liệu và đối chiếu bằng dữ liệu thật.

Mở phạm vi triển khai của ADR-0035 từ Docker local sang Docker riêng trên VPS đã triển khai theo ADR-0069. Giữ nguyên reader chỉ đọc, mTLS, source revision, token hiện có và quyền Team/nhân sự. Không chọn một cơ chế Identity hay tích hợp mới.

VPS là nơi duy nhất chạy reader, CRM collection worker và lịch Facebook. Local tắt lịch qua service có audit, dừng worker an toàn rồi dừng reader; ba container không tự restart. Compose local mặc định loại ba dịch vụ bằng profile `facebook-local-recovery`. Chỉ được chuyển lại sau khi dừng toàn bộ bộ đồng bộ trên VPS và đối chiếu dữ liệu hai nơi.

VPS dùng overlay cuối `compose.facebook-vps.yaml`, worker/beat ghim image CRM đã kiểm chứng tương thích với API; runner riêng chỉ giữ hai lịch `dispatch_collections` và `run_schedules`. Webcake worker đang chạy giữ nguyên. Không bật ERP jobs, source-retention hoặc Webcake polling bằng beat này. Giữ lịch selective năm mốc và giới hạn tháng hiện tại theo ADR-0061.

Sao lưu trước chuyển ở cả hai nơi. Không restore database local đè VPS; giữ dữ liệu và checkpoint đã công bố, phục hồi tác vụ bị ngắt theo logic sẵn có rồi lấy snapshot mới. Đối chiếu tiền nguồn–snapshot–báo cáo, kiểm tra số chưa phân bổ riêng và ghi rõ thiếu coverage nếu có.

Vận hành: [Facebook trên VPS](../operations/facebook-vps.md). Các mục chưa nghiệm thu chung của VPS không được coi là đã đạt chỉ vì đồng bộ Facebook hoạt động.
