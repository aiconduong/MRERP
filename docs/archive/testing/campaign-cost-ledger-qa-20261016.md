# Campaign cost ledger — QA local 16/10/2026

## Phạm vi

Tab Campaign Facebook đọc current CampaignCoverage qua cost-details; không migration, không thay snapshot/tỷ giá, không ghi Sheet/AdCost/Order, không gọi Meta khi mở/lọc. Triển khai bằng image bổ sung chỉ các module cost-details, cpqc, urls và ba file frontend liên quan; worker/beat không khởi động lại.

## Kết quả

- Regression campaign, CPQC, collection và ledger: 64 tests, 61 đạt; 3 test khóa PostgreSQL bị skip trong SQLite QA. Sau đó thêm 2 kiểm thử zero inventory/selected policy, suite ledger cùng CPQC 22/22 đạt.
- Kiểm tra group nhiều campaign, nhiều currency, tiền thập phân, thiếu rate/coverage, snapshot cũ không cộng trùng; tổng không phụ thuộc phân trang; drawer signature cũ trả 409.
- Scope: Ads own/shared account, Leader Team, CEO unassigned riêng; đoán account/row/Team, accountant, grant bị thu hồi và phiên/employment không hợp lệ bị chặn. Không trả snapshot payload/token.
- Playwright 4/4: ledger desktop/mobile (mode, giữ filter, drawer bàn phím, Team refresh, panel đóng sau reload, giữ số khi poll lỗi), regression xếp hạng cả hai nguồn.
- Frontend build/lint đạt (lint còn warning cũ; build cảnh báo bundle lớn). OpenAPI validate đạt, migration drift không thay đổi, docs checker và diff check đạt.
- Impeccable detector không có findings; independent reviewer SHIP trên desktop/mobile/drawer.

## Đối chiếu dữ liệu local

Leader Thế Anh đọc được Team EDU; CPQC tổng và từng người trong 6 nhân sự khớp nguồn facebook_sheet của Thống kê cho 01–15/10. Bằng chứng tiền/snapshot giữ trong tmp/campaign-cost-real-check.json (private local, không đưa số liệu thật vào fixture).

Coverage 114/126 tài khoản đủ toàn kỳ; giao diện ghi Tạm tính. Đây là khớp hai màn hình trên snapshot hiện có, không tuyên bố đủ nguồn hoặc khớp chi tiết Sheet ngày 14–15. Bảng bỏ hàng inventory không phát sinh, giữ nguyên tổng tiền; đo tại local thời gian API giảm từ khoảng 18,7 giây xuống 0,69 giây.

## Giới hạn

Kiểm thử cập nhật là QA giả lập, không khởi tạo lượt Meta thật trong task này. Cơ chế collection và quyền token được tái sử dụng; token không đi qua endpoint mới. Không nghiệm thu production hoặc đối chiếu Sheet mới.
