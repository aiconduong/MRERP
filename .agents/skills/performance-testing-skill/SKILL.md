---
name: performance-testing-skill
description: Plan, run, or analyze bounded load, concurrency, capacity, and endurance tests for MRERP/MRECRM (nhiều phiên cùng lúc, dữ liệu lớn, benchmark 100 phiên). Use for multi-user or large-data performance verification; excludes routine tests, browser-only lag, and ordinary implementation work.
---

# Load test (MRERP)

Bản chuyển thể từ performance-testing-skill của jovd83 (MIT, xem `LICENSE`).
Phạm vi được phép ở `AGENTS.md`; tiền lệ ở `docs/testing/load100-20261107.md`,
`docs/testing/crm-scale80-20261109.md`, `docs/testing/webcake-load-qa-20261105.md`.

## Ranh giới trước khi chạy

1. Đọc script, URL đích, chế độ chạy và bộ dữ liệu trước khi chạy.
2. Xác định người dùng muốn: lập kế hoạch, phân tích kết quả có sẵn, hay **cho phép tạo tải**.
3. Tạo tải chỉ trên môi trường cô lập: Docker project riêng, DB QA riêng (ví dụ `mrecrm-qa`, `mrerp-load100`),
   network internal. Không mount volume dữ liệu/secret thật.
4. Không gọi Meta, Google Ads, Webcake, WhatsApp thật; dùng adapter giả.
5. **Không tạo tải lên VPS/production** dù có sẵn khoá SSH, trừ khi người dùng yêu cầu rõ trong chat cho lần đó.
6. Máy local dùng chung: báo trước rủi ro tranh chấp tài nguyên.
7. Chưa được phép chạy thì chỉ lập kế hoạch hoặc phân tích kết quả cũ.

## Mô hình tải

- Ghi rõ: số phiên, số tài khoản thật sự khác nhau, think time, thời lượng, cỡ dữ liệu, kỳ báo cáo.
- Phân biệt số khách hàng với số Order/dòng campaign và tăng trưởng nhiều năm.
- Trộn thao tác giống thật: báo cáo CRM, CPQC, chi tiết chi phí, kiểm phiên, import của Leader, webhook Webcake.
- Phủ các vai trò liên quan (CEO, Leader, nhân viên, BackOffice) và phạm vi Team.
- Định nghĩa điều kiện dừng và ngưỡng đạt **trước** khi tạo tải; lấy ngưỡng từ tài liệu dự án.

Đọc [workload and evidence](references/workload-and-evidence.md) khi thiết kế các nấc tải,
so sánh lượt chạy hoặc đánh giá lỗi khi chạy song song.

## Chạy từng nấc

- Dùng công cụ có sẵn: `scripts/crm_performance_load.cjs` (Playwright request),
  `scripts/qa_webcake_load.py`, `scripts/identity-load-check.mjs`. Không cài k6/JMeter/Locust mặc định.
- Chạy baseline ngắn trước; kiểm đăng nhập, dữ liệu, nơi lưu kết quả rồi mới tăng tải.
- Dừng khi sai đích, setup hỏng, hoặc chạm điều kiện dừng.
- Chỉ tăng tới mức đã được cho phép; không đổi số worker/CPU ngoài thí nghiệm đã nói.

## Thu và đọc kết quả

- Ghi phân phối độ trễ (p50/p95), throughput, lỗi, tài nguyên CPU/RAM khi đo được.
- Tách từ chối hợp lệ (403, xung đột) khỏi lỗi thật; báo cả hai.
- Mất dữ liệu ghi mà HTTP vẫn 200 là thất bại.
- Tách theo từng loại thao tác; trung bình chung che mất thao tác chậm.
- Load test HTTP không đo render hay độ mượt khi gõ (dùng `web-perf`).

## Báo cáo

- Ghi vào `docs/testing/<chủ-đề>-YYYYMMDD.md`: lệnh, môi trường, kịch bản, ngưỡng, kết quả, giới hạn.
- Nêu thao tác bị bỏ, chỉ số thiếu, lượt chạy ngắn, quy mô chưa thử.
- Không chép credential hay dữ liệu khách vào kết quả.
- Bằng chứng chưa đủ thì nói chưa đủ, không đánh dấu đạt nghiệm thu.
