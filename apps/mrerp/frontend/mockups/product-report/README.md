# Mockup báo cáo sản phẩm

Đề xuất giao diện độc lập để người dùng duyệt; chưa phải quyết định hoặc thay đổi production. Miền dữ liệu nghiệp vụ thuộc MRECRM.

Chạy từ `apps/mrerp/frontend`:

```sh
npm exec vite -- --config vite.mockup.config.ts --port 4204
```

Mở http://127.0.0.1:4204/mockups/product-report/.

- Ba tab: **Tổng hợp MKT**, **Tổng hợp sản phẩm**, **Xếp hạng & hiệu suất**. Tổng hợp sản phẩm có tab riêng, không đặt trong “Cách xem”.
- Bảng sản phẩm có bốn dòng CPQC, Doanh số, Số đơn, %CPQC; tổng kỳ và các ngày trong tháng. Có bộ lọc, khoảng ngày, toàn màn hình; chọn số đơn hoặc doanh số ở tổng hay từng sản phẩm để xem đơn nguồn, 20 đơn/trang.
- Dialog đơn nguồn hiển thị sản phẩm, combo, PHP, phí ship và quy đổi minh họa 398 VND/PHP. Fixture có đơn #101 của LINHTX: combo 1.199 PHP, ship 0, gán COFFEE SHOP AT HOME; đơn #102 của DIEPEDU: 699 PHP + ship 80, chưa gán sản phẩm.
- Nhóm chưa gán nằm cuối bảng, vẫn đóng góp số đơn và doanh số vào tổng. Có thể tìm/chọn sản phẩm rồi áp dụng cho đơn chưa gán trong bộ nhớ; tổng số đơn, doanh số và CPQC không đổi. Tải lại trang khôi phục fixture.
- **Quảng cáo** ở menu trái dẫn đến bảng chi phí cũ; trên điện thoại dùng hai nút Thống kê / Quảng cáo. Chọn CPQC mở bảng chi phí với phạm vi tương ứng.
- Tái sử dụng `CRMAdsLedger` và `CRMProductCosts` không sửa hai component. Fixture tổng hợp hỗ trợ đến ngày 10, đủ tháng và chưa có dữ liệu; `fetch` bị chặn trong entry mockup.
- Không thay Sheet, Apps Script, API, database hoặc dữ liệu thật. Bản mẫu không chứng minh authorization hay tích hợp production.

Ghi nhận kiểm tra của phiên: typecheck đạt; lint có hai cảnh báo Fast Refresh tại entry. `fixture.test.ts` chạy qua Node strip-types đạt các kiểm tra tổng, đơn duy nhất, combo, ship, gán lại, lặp thao tác, rỗng và tháng 31 ngày. Reviewer chấp nhận bản mở rộng đơn nguồn, không yêu cầu sửa thêm. Ảnh kiểm tra tại `.impeccable/review/product-report-20261110/`: `desktop.png`, `mobile.png`, `orders-desktop.png`, `unassigned-desktop.png`, `orders-mobile.png`. Chờ người dùng duyệt trước khi triển khai production.

[DESIGN.md](DESIGN.md) ghi lại thiết kế riêng của mockup, không thay thế tài liệu thiết kế hoặc source of truth toàn repository.
