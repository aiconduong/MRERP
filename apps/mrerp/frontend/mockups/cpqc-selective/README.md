# Mockup đồng bộ CPQC chọn lọc

Trạng thái: mockup để duyệt, chưa triển khai scheduler hoặc backend.

Mở `/mockups/cpqc-selective/` trên Vite mockup cổng 4203. Chạy bằng Node Vite với `--config vite.mockup.config.ts` từ frontend. Route tách khỏi ERP cổng 4173.

Chọn Tình huống hoặc Bước tiếp để đi qua ưu tiên, nguồn phát sinh trở lại, chờ hạn mức, chênh lệch và đối chiếu đạt. Chi tiết đồng bộ mở drawer có 126 nguồn giả, lọc nguồn, tạm dừng/tiếp tục, đối chiếu tiền, thời gian và lịch 5 mốc. Lưu lịch chỉ thay state trong trang. Tất cả số tiền, tài khoản và thời gian là minh họa. Không được dùng ảnh mockup để xác nhận dữ liệu hoặc hiệu năng thật.

Tái sử dụng CRMAdsLedger và CSS production, fixture tổng hợp có sẵn; fetch guard của fixture chặn API thật. Component bảng, API/schema, DB và lịch thật không thay đổi. Bản này không thực hiện nghiệm thu 3 ngày/15 mốc.

Kiểm tra: `node mockups/cpqc-selective/verify.cjs` từ frontend. So sánh bảng với route `?baseline` dùng cùng component/fixture, kiểm tra đầy đủ cột ngày, desktop/mobile, pause/resume, các bước, đối chiếu/lấy lại, thời gian, Escape và không phát sinh API request.
