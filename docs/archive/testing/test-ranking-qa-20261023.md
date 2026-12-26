# QA bảng Test — 23/10/2026

Phạm vi: [ADR-0048](../../decisions/0048-kanban-test-ranking.md), bảng Test gộp Team từ MREKANBAN. Không cấp sao/tiền hoặc thay quyền nghiệp vụ Kanban.

## Kiểm thử local

- ERP: 11 test đạt (`rewards_domain.test_kanban_ranking`, `rewards_domain.test_compact_rewards`), gồm quyền account/employment/capability, redaction, gộp UUID qua Team, đồng hạng, dedup, tác giả chưa xác định và lỗi nguồn.
- Frontend: 5 Playwright test đạt (Test mới và 4 compact rewards). Test mới chạy lại sau sửa header Hạng trên mobile; cả 1440/390 không tràn trang. Kiểm đổi tháng, pending, lỗi/thử lại, độc lập Ads và Đổi thưởng.
- TypeScript và Vite build đạt; còn cảnh báo bundle lớn hơn 500 kB đã có. OpenAPI validate không lỗi, 6 cảnh báo enum chấm công đã có.
- Reviewer độc lập yêu cầu giữ Hạng một dòng ở 390px; đã sửa và reviewer xác nhận resolved, disposition ship cho finding này. Surface brief cập nhật sau sửa.

## Kiểm thử nguồn Kanban

Chạy image phát hành dựa trên chính image VPS đang chạy, chỉ thêm endpoint/settings/route/dependency đã duyệt. Không đưa các thay đổi UI chưa triển khai từ working tree Kanban lên VPS.

Lượt SQLite tổng thể thất bại vì suite hiện hành yêu cầu PostgreSQL (pgcrypto, UNACCENT, migration và concurrency); không coi là đạt. Lượt diagnostic trước đó gặp lỗi tiến trình, đã dừng dùng kết quả. Suite đầy đủ được chuyển sang PostgreSQL 16 riêng trên mạng Docker internal, không gắn dữ liệu/config production. Dùng MD5 hasher chỉ trong tiến trình test cho fixture, không đổi hasher runtime.

PostgreSQL: **641 test đạt**, 221,285 giây; `makemigrations --check --dry-run` không có thay đổi. Image được kiểm thử chính là image phát hành.

## Backup và khôi phục

- ERP snapshot trước cutover: `backups/local-20261023T041846Z-26a0eada`; dump/media đã có checksum, không reset/seed live.
- Kanban: snapshot nhất quán khi web tạm dừng, sau đó mở lại; PostgreSQL custom dump và storage/config archive mã hóa GPG AES256. Bản mã hóa ngoài VPS tại `backups/kanban-test-ranking-20261023`, khóa khôi phục giữ riêng ngoài Git.
- Checksum hai bản mã hóa giữa VPS và máy local khớp; giải mã kiểm lại SHA256 khớp bản gốc. Restore dump vào PostgreSQL riêng thành công, có 258 thẻ/243 bình luận; tar archive kiểm đọc thành công 634 mục. Không restore lên production.
- Không có migration mới; `migrate --plan` trên VPS trước phát hành không có thao tác chờ.

## Triển khai và đối chiếu

Đã triển khai Kanban VPS và backend/frontend MRERP local. Kanban healthcheck healthy; ERP frontend/API hoạt động. Không thay CRM hoặc worker/beat. Kanban commit `96c82be` trên branch `codex/test-win-ranking-20261023`; runtime overlay dựa trên image thực tế, giữ tính năng cũ ngoài git baseline.

Kết nối thật phát hiện lệch đồng hồ dưới một giây giữa máy local và VPS: token được tạo ngay bị iat future, cùng token sau một giây được nhận. Sửa client lùi iat 2 giây trong cùng thời hạn 30 giây (còn khoảng 28 giây khi gửi), không nới expiry server. Thêm test giải mã tại đồng hồ server chậm một giây; chạy lại cả 11 ERP tests đạt.

API nguồn qua HTTPS trả đúng 7 thẻ tháng 10 từ 3 nguồn tháng. API ERP dùng nhân sự Staff thật, không tạo session hoặc sửa business data, trả 7 win/5 người/0 pending; đối chiếu từng người với nguồn và bốn alias người dùng xác nhận. Hai người 2 mã đồng hạng 1, ba người 1 mã đồng hạng 2. Tháng 9 trả 3 win và 2 mã cần xác nhận; tháng 11 chưa cấu hình trả configured=false. Không đưa nội dung thẻ/comment hoặc dữ liệu cá nhân thật vào fixture/Git.

Chỉ các nguồn theo tháng đã được đối chiếu được cấu hình. Khi có bảng tháng mới hoặc tác giả mới cần bổ sung liên kết theo [hướng dẫn vận hành](../../operations/kanban-test-ranking.md). Không có tự khóa tháng hoặc UI xử lý tranh chấp tác giả trong đợt này.


Đã mở UI ERP thật với phiên Leader hiện hành: Sao & Đổi thưởng → Bảng xếp hạng → Test hiển thị đủ 5 dòng, Team EDU/Malaysia và tổng 7. Ảnh bằng chứng giữ local ignored, không commit dữ liệu thật. Các container/database QA và plaintext backup tạm đã dọn sau kiểm chứng; giữ bản backup mã hóa ngoài VPS và image quay lui.
