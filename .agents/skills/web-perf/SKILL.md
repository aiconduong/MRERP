---
name: web-perf
description: Measure and diagnose MRERP/MRECRM browser page loading, scrolling, selection, typing lag, rendering, and memory (React + Vite frontend, CRM report tables). Đo và chẩn đoán trang chậm, giật, lag khi gõ. Use for frontend performance evidence; excludes SQL-only optimization and API load testing.
---

# Đo hiệu năng trên trình duyệt (MRERP)

Bản chuyển thể từ web-perf của Cloudflare (Apache-2.0, xem `LICENSE`).
Phạm vi và quy tắc ở `AGENTS.md`. Skill này để tìm chỗ tốn thời gian ở frontend,
không phải để thiết kế lại trang.

## Xác định quan sát

1. Trang nào (`apps/mrerp/frontend`), thao tác chậm cụ thể là gì (mở báo cáo CRM, đổi kỳ, cuộn bảng, gõ tìm…).
2. Ghi viewport, trình duyệt, cỡ dữ liệu, bộ lọc, Team, kỳ báo cáo.
3. Dùng công cụ có sẵn: Browser pane (`preview_start` theo `.claude/launch.json`),
   `read_network_requests`, `javascript_tool` với `performance` API. Không tự cài MCP mới.
4. Tách thao tác chỉ đọc khỏi thao tác lưu/xoá. Thao tác ghi chỉ làm trên DB demo/QA.

## Thu trace nhỏ nhất đủ dùng

- Tải trang: navigation timing và resource timing.
- Cuộn, chọn, gõ: đo đúng tương tác đó, không chỉ reload.
- Xem main thread, layout, paint, scripting khi công cụ cho phép.
- So lần đầu với lần cập nhật sau và khi cache đã ấm.
- Ghép khoảng khựng với request API và lúc DOM bị thay.
- Đo kích thước response thật (nén/không nén), không lấy cỡ file nguồn.
- Không gọi đồng bộ CRM hoặc ASSETCONTROL trong request tải Dashboard (AGENTS.md §6) — nếu thấy, đó là phát hiện.

Đọc [grid profiling](references/grid-profiling.md) khi vấn đề là bảng lớn
(báo cáo CRM, CPQC, danh sách đơn), virtualization hoặc cập nhật lặp lại.

## Đọc kết quả

| Quan sát | Chứng minh được gì |
|---|---|
| Thời gian server trả về | Chờ dữ liệu, không phải lúc vẽ xong |
| DOM cập nhật lớn | Chỗ cần điều tra, chưa phải độ trễ cụ thể |
| Trace tương tác | Thời gian trình duyệt tiêu ở đâu cho thao tác đó |
| Đọc code | Một đường có thể tốn, cần đo |
| Ảnh chụp | Trạng thái nhìn thấy lúc chụp |

Không báo FPS, INP, long task hay bộ nhớ khi chưa đo thật. Một trace không phải số liệu p75 toàn hệ thống.

## Khi thiếu công cụ đo

- Vẫn đọc code và network nếu hữu ích; nói rõ phép đo nào chưa có và vì sao.
- Trang rỗng hoặc chưa đăng nhập không chứng minh bảng đầy dữ liệu chạy nhanh.
- Không reset dữ liệu hay tạo tài khoản thật chỉ để đo.

## Kết luận

- Xếp điểm nghẽn theo ảnh hưởng tới người dùng và độ chắc của bằng chứng.
- Chỉ ra thao tác và vị trí code khi biết.
- Đề xuất một thử nghiệm cụ thể, không đưa checklist chung chung.
- Nếu cần đo nhiều người dùng cùng lúc, chuyển sang `performance-testing-skill`.
- Bằng chứng quan trọng ghi vào `docs/testing/<chủ-đề>-YYYYMMDD.md` theo mẫu các file có sẵn.
- Không đưa dữ liệu khách hàng thật, số điện thoại, tên khách vào báo cáo.
