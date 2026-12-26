# ADR-0073 — Tham chiếu sản phẩm báo cáo theo Team

- Status: `Accepted`
- Date: `2026-11-10`
- Approval: Người sở hữu yêu cầu sửa mapping Webcake/campaign, combo chưa rõ để chưa xác định, bảo toàn EDU/Tổng hợp MKT và không tác động Sheet/Apps Script.

## Quyết định

MRECRM sở hữu ProductReference có UUID, Team UUID, tên chuẩn, alias, phiên bản và căn cứ. Webcake và campaign dùng cùng resolver, so khớp chính xác sau chuẩn hóa Unicode, dấu gạch và khoảng trắng. Không fuzzy matching, không lấy tên page làm sản phẩm. Alias không được chỉ tới hai sản phẩm trong cùng Team; dữ liệu cũ mâu thuẫn phải trả chưa xác định.

Tham chiếu này chỉ phục vụ phân nhóm báo cáo. Không thay trường product của inbox/Order, khóa nghi trùng, quyết định accepted, giá, ship, tỷ giá, ngày hoặc nhân sự của đơn cũ. Không thay công thức MKT, CPQC hay doanh số. UUID tham chiếu được trả trong chi tiết nguồn và nhóm chi phí; chưa backfill FK vào các dòng nguồn cũ.

Campaign ưu tiên tên/alias nguyên vẹn; nếu không khớp mới tách ranh giới `[AD…]` đã có hoặc toàn bộ hậu tố thuộc ngữ pháp hẹp (ngày, TEST, VD/V, SCALE, Bản sao, Camp nhân). Hậu tố lạ giữ chưa xác định. Không cắt mọi dấu gạch vì tên sản phẩm có thể chứa gạch hoặc số.

Webcake chỉ dùng trường product có giá trị hoặc lựa chọn khách đã gửi trong fields. Chuỗi literal `product` không là tên sản phẩm. Một sách, một tên được trích rõ có thể ghép; combo nhiều sách thiếu sản phẩm đại diện không chọn cuốn đầu và không chia tiền. Sản phẩm riêng được gửi rõ chỉ ghép khi đã có trong catalog. Các trường mâu thuẫn giữ chưa xác định.

Danh mục được khởi tạo từ tên trích được trong dữ liệu đã lưu, không gọi nguồn ngoài. Lệnh mặc định dry-run; apply cần actor/reason, ghi audit, không ghi nguồn tiền. Alias chỉ thêm bằng thao tác vận hành có căn cứ và version; chưa mở API/UI quản trị mới. Các lệnh quản trị dùng transaction/khóa chung chỉ trên đường quản trị, không khóa webhook.

## Tương thích và triển khai

Migration chỉ tạo bảng tham chiếu. Trước seed, cách xem chi phí sản phẩm giữ nhãn legacy; sau seed dùng catalog Team. Cache cách xem sản phẩm chứa catalog/version; MKT không đổi key do catalog. Không đẩy giả sự kiện doanh số hoặc gọi lại Facebook chỉ vì thay tên sản phẩm.

Sao lưu CRM trước migration; đối chiếu snapshot nguồn, ledger và MKT trước/sau. Nâng API có migration trước khi khởi động; rollback image giữ bảng mới, không restore đè đơn phát sinh. Facebook worker/Beat/reader local phải tiếp tục tắt theo ADR-0072. Không thay phiên bản collector VPS trong đợt này.

## Giới hạn

Chưa có căn cứ gán sản phẩm đại diện cho combo, alias dịch tên hoặc hậu tố tùy ý. Danh mục không phải bằng chứng tất cả nguồn đã ghép. Tab Tổng hợp sản phẩm của mockup chưa phải endpoint nghiệp vụ mới; phần này cung cấp tham chiếu dùng chung cho API chi phí và chi tiết doanh số hiện có. Việc triển khai bảng tổng hợp mới cần đối chiếu cả doanh số lịch sử chưa có đơn nguồn.

Xem [vận hành và mapping còn thiếu](../operations/product-mapping.md), [QA](../archive/testing/product-mapping-20261110.md).

## Mở rộng được duyệt: Tổng hợp sản phẩm và tab Ads — 10/11/2026

Người sở hữu duyệt endpoint đọc riêng và đưa giao diện đã duyệt lên VPS. Bảng mới là phép phân nhóm cùng snapshot Tổng hợp MKT, không có sổ tiền thứ hai. `ProductReference` UUID dùng làm bộ lọc nguồn; không thay hợp đồng chi phí sản phẩm của Quảng cáo. Dữ liệu lịch sử chỉ có tổng và combo chưa có sản phẩm báo cáo đi vào nhóm chưa xác định, không tạo đơn giả. CPQC chưa phân bổ giữ trong tổng Team. Mỗi ngày phải bảo toàn count/value/ad_cost; sai lệch trả lỗi thay vì công bố số khác MKT.

Tab Ads lấy UUID/vị trí từ context ERP và kiểm lại Team tại server. Tổng Team trả riêng với người được xem Team; người chỉ xem mình không nhận tổng ngoài quyền. Cache và freshness của endpoint mới gồm catalog/version cùng phiên bản nguồn và phạm vi quyền. Không thêm migration, quyền ghi mapping hoặc thao tác sửa đơn. Xem [kiểm thử và triển khai](../archive/testing/product-summary-20261110.md).

**Cập nhật 01/12/2026:** bỏ điều kiện chỉ người có mã Ads mới có tab; mọi nhân sự Ads của Team có tab, xếp theo mã ERP, tên theo mã Ads hoặc tên ngắn (`erp_code`, `tab_label` trong `report_employees`). Xem [crm-requirements](../product/crm-requirements.md).


## Sửa nhận diện sản phẩm và encoding được duyệt — 14/11/2026

Người dùng yêu cầu sửa bộ ghép sản phẩm, hợp nhất biến thể tên JUICE lỗi mã hóa, giữ nguyên doanh số/số đơn/CPQC và đối chiếu trên bản sao trước khi đưa VPS. Chỉ đổi lớp phân nhóm báo cáo, không sửa đơn, payload, snapshot hoặc lịch sử tiền.

- Đọc tên sách một cuốn sau `Buy 1 BOOK:` không bắt buộc ngoặc kép; nhận thêm mẫu `Buy COMBO: 1 BOOK...` và các tên sách được nêu rõ. Không chọn cuốn đầu làm sản phẩm đại diện.
- Với form sách có lựa chọn mua hàng, `radio_input_2` chứa tên thuần được đối chiếu catalog trong cùng Team như một căn cứ sản phẩm đại diện. Giá trị Buy trong trường này vẫn là lựa chọn mua, không phải tên thuần. Chỉ trường này đứng một mình không đủ. Tên sản phẩm tường minh là căn cứ chính; tên gói mua/ấn bản chỉ dùng dự phòng vì có thể khác tên đại diện. Không dùng cặp tên này để tự tạo alias toàn cục. Các trường sản phẩm tường minh mâu thuẫn nhau vẫn giữ chưa xác định. Tên chưa có catalog không tự fuzzy-match.
- Bổ sung catalog từ tên sách đầy đủ đã lưu bằng command `reconcile_products --source webcake`: mặc định dry-run, apply có actor/reason/audit và idempotency. Không đọc Meta/Webcake mới; không lấy tên page/khách hay mọi radio làm tên sản phẩm.
- Hậu tố campaign chỉ mở rộng grammar đã kiểm chứng: EDU kèm số, BÀI/P/ĐH/CAMP/NHÓM kèm số, ngày và các marker cũ; không cắt hậu tố bất kỳ.
- `product-reference-v2` phục hồi một lần encoding UTF-8 bị đọc nhầm cp1252/latin1 nếu round-trip khớp và dấu hiệu lỗi giảm, không bỏ ký tự. Khi biến thể lỗi trùng duy nhất tên chuẩn, Catalog trả chung UUID chuẩn và redirect UUID cũ khi lọc. Bản ghi nguồn và hai UUID catalog gốc vẫn giữ; không xóa lịch sử. Nhiều ứng viên chuẩn thì không tự chọn.
- Cache/freshness sản phẩm chứa phiên bản resolver, tránh trả kết quả cũ. Tổng Team/người/ngày phải giữ nguyên cả khi dịch chuyển tiền từ nhóm chưa xác định sang sản phẩm đúng. Admin vẫn 90% trong Tổng hợp MKT; không mở rộng policy sang báo cáo sản phẩm.
