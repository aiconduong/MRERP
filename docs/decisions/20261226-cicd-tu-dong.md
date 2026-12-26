# Staging gộp nhanh, main xanh là tự lên web thật

- Status: `Accepted`
- Date: `2026-12-26`
- Deciders: `Người dùng (chủ dự án)`
- Related source of truth: `.claude/CLAUDE.md`, `.github/workflows/staging-gate.yml`, `.github/workflows/repository-quality.yml`
- Related open decision: `Không có`
- Supersedes: `Luồng 23/12/2026: PR vào Staging phải chờ đủ test, và đồng ý từng lần trước khi lên web thật`
- Superseded by: `Không có`
- Status rationale: `Người dùng 26/12/2026 giao bản thiết kế CI/CD đã chốt: "đọc file và thiết lập CI CD cho repo MRERP".`

## Context

PR vào `Staging` chờ khoảng 7 phút mới gộp được. Web thật được đưa lên bằng tay, không có khóa chung, dễ quên worker và dễ đè nhau.

## Decision

1. PR vào `Staging` chỉ kiểm nhẹ (**Đạt vào Staging**: tài liệu, kiểm kiểu máy chủ, dựng giao diện). Test đầy đủ chạy sau khi gộp, không chặn; đỏ thì người gây ra sửa ngay.
2. Đã vào `Staging` là sẽ lên web, lấy hết, không chọn lọc.
3. Vào `main` qua nhánh `release/…` chụp từ `Staging`, phải xanh ở **Đạt để gộp**. Ai cũng mở được.
4. `main` xanh là tự lên production, không có bước duyệt. Gộp PR vào `main` chính là đồng ý đưa lên. Phần này có hiệu lực khi đợt 2 được bật; trước đó vẫn đồng ý từng lần.

## Consequences

- `Staging` có thể đỏ trong lúc chờ sửa; release chụp lúc đó sẽ không qua được **Đạt để gộp**.
- Lượt kiểm khi push mang tên **Kết quả sau khi gộp**, để không ghi trạng thái hỏng lên commit của PR release.
- Thay đổi bảng dữ liệu và ba bộ đọc quảng cáo, sàn vẫn cần người làm tay.
