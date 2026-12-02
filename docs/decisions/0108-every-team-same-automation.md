# ADR-0108: Mọi Team chạy cùng một luật, Team mới chỉ cần điền token và khóa

- Status: `Accepted`
- Date: `2026-11-26`
- Deciders: Người dùng 26/11/2026:
  - "làm cho tất cả tự động như nhau";
  - "kể cả ngày mai có một Team mới thì người ta chỉ cần điền hết token, API vào là có ngay chỉ số";
  - duyệt kế hoạch "Team mới chỉ cần điền token/API là có chỉ số".
- Related source of truth: [Yêu cầu CRM](../product/crm-requirements.md), [ADR-0096](0096-google-ads-cost-sync.md), [ADR-0097](0097-cpqc-rule-follows-new-accounts.md), [ADR-0098](0098-webcake-auto-attribution-and-free-combo.md), [ADR-0107](0107-webcake-workspace-sweep-and-bulk-attach.md)
- Supersedes:
  - luật "chỉ CEO tạo quy tắc CPQC đầu tiên thì Facebook mới có chi phí": quy tắc nay là tùy chọn để ghi đè;
  - "ô USD chỉ có ở khối GG";
  - "đơn Webcake chỉ nhận PHP/VND".
- Superseded by: `Không có`
- Status rationale: Ngày 26/11, Malaysia đã nối Facebook nhưng bảng chi phí vẫn trống. Facebook cần lịch đọc bật tay và quy tắc CPQC do CEO chốt, mà hai thứ này chỉ EDU có. Google thì tự đọc và mặc định tính campaign VIT. Rà toàn hệ thống không thấy mã Team nào bị gắn cứng. Lỗi nằm ở chỗ nhiều phần chỉ chạy khi có người cấu hình tay, hoặc chỉ nhận PHP và VND.

## Decision

Các Team chỉ khác nhau ở **đầu vào**: token Facebook, MCC Google, khóa Webcake và tỷ giá tháng của từng loại tiền. Code không có nhánh riêng cho Team nào.

### 1. Chi phí Facebook chạy như Google

- **Chưa có quy tắc thì dùng mặc định.** Trước quy tắc CPQC đầu tiên của Team, chi phí Facebook tính **campaign VIT** nhân **ô tỷ giá tháng của Team** cho đúng loại tiền của tài khoản. Cách tính giống `google_cost`.
  - Mặc định chỉ áp cho các tháng trước quy tắc đầu tiên. Từ quy tắc đầu tiên trở đi, quy tắc của CEO thay mặc định và được chép sang các tháng sau như cũ. Vì vậy số của EDU không đổi.
  - Tài khoản có loại tiền chưa có ô tỷ giá thì không tính. Báo cáo ghi rõ: "Có tài khoản Facebook tính tiền bằng MYR chưa có tỷ giá…". Không đoán tỷ giá.
  - Đã kiểm trên production 26/11: không Team nào có số Facebook trước tháng có quy tắc đầu tiên.
- **Lịch đọc tự tạo.** Khi nguồn của Team đã liệt kê tài khoản (token riêng của Team, hoặc nguồn chung do CEO cấp), CRM tạo lịch `selective` một lần. Lịch đã bị tắt thì không bật lại. Lệnh `ensure_team_cost_setup` vá cho các Team đã nối trước thay đổi này.
- **Tài khoản mới tháng sau vẫn được tính.** Khi tháng mới chưa có quy tắc riêng, `extend_policy` thêm tài khoản mới vào quy tắc được chép sang tháng đó.
- Không tự tạo quy tắc nào. Bản vá tay cho Malaysia ngày 26/11 vẫn giữ, vì nó trùng với mặc định (vit_only, 26.250).

### 2. Một bảng tỷ giá cho mọi loại tiền

- `SalesExchangeRate.rates` lưu tỷ giá sang VND của các loại tiền khác, ví dụ `{"MYR": "5800"}`. PHP vẫn ở `rate`, USD ở `usd_rate`. Mỗi loại tiền được chép sang tháng sau như ô PHP.
- Khối FB hoặc GG chưa có ô riêng thì dùng ô của cả Team. Ô USD có ở mọi khối.
- Danh sách loại tiền chỉ ở một chỗ: `combo_price_v1.CURRENCIES` và `currencies.py`. Doanh số Webcake, chi phí Facebook và chi phí Google đều đọc cùng bảng này.
- Giao diện hiện một ô cho mỗi loại tiền mà Team thật sự dùng (tài khoản quảng cáo và đơn hàng). CEO hoặc Kế toán sửa như ô PHP.

### 3. Đơn hàng: mọi đường nhận đơn dùng chung một luật

- Cách đọc giá chung (`default_policy`) dùng cho mọi loại tiền khác VND của page (RM/MYR, ฿/THB, S$/SGD…), không chỉ PHP. Hai loại tiền trong một lựa chọn thì giữ đơn, không đoán.
- Đọc lịch sử, Tự đọc đơn (ADR-0107) và lượt bù mỗi giờ dùng cùng cách đọc với webhook.
- Lượt bù mỗi giờ chạy cho mọi Team đã bật Tự đọc đơn trên giao diện, không chỉ Team ghi trong tệp của máy chủ.
- Giá CEO hoặc Kế toán xác nhận tay cho đơn đi tiếp: đơn được ghi, không bị giữ lại vì "Team chưa có cấu hình giá".
- Người của Team chưa có tệp giá vẫn hiện trong danh sách cấu hình khóa.
- Đơn trùng vẫn so khắp các Team (ADR-0085), không đổi.

### 4. Người chạy thay khi người tạo mất quyền

Lịch đọc Facebook và khóa Team Webcake chạy dưới tên người đã cấu hình. Nếu người đó không còn quyền CEO hoặc Leader của Team, CRM thử lần lượt những người khác đã cấu hình Team này (tối đa 6 người). ERP vẫn quyết định quyền ở từng lần. Không tạo tài khoản dịch vụ, không cấp quyền mới. Mỗi lần đổi người đứng tên lịch đều ghi Audit `campaign.schedule_actor_replaced`.

### 5. Khối GG, sản phẩm, thị trường

- Team đã nối Google (có tài khoản đọc được) tự có khối FB/GG, như ERP đã bật cờ `ads_unit_split`. Không cần vào Django admin.
- Team chưa có sản phẩm nào thì worker tự tạo danh mục đầu tiên từ đơn và tên campaign đã lưu, theo đúng luật của lệnh `reconcile_products --apply`. Team đã có danh mục thì không bị đụng.
- **Cập nhật 01/12/2026 (người dùng: "Tự thêm vào danh mục"):** báo cáo sản phẩm đọc thêm tên sản phẩm form tự ghi (`product_name`, form Trend) khi form không có trường `product` hay lựa chọn "Buy …". Tên này được tự thêm vào danh mục của mọi Team, kể cả Team đã có danh mục (`reconcile_products --form-names-only`), tối đa 6 giờ một lần mỗi Team. Chỉ thêm mới, không đổi tên hay gộp; tên sách, tên combo và tên campaign của Team đã có danh mục vẫn do Leader xử lý.
- **Cập nhật 01/12/2026 (Trend FB):** tên campaign `MÃ-VIT-<sản phẩm>-<ghi chú>` mà tên sản phẩm có dấu gạch (HEAVY-DUTY, ANTI-ABRASION) không khớp luật "phần thứ ba theo dấu -". Sau luật khớp nguyên tên và luật Sheet, CRM tìm tên sản phẩm (hoặc tên gọi khác) có trong danh mục nằm ngay đầu phần sau `-VIT-`, theo sau là `-` hoặc hết tên; nhiều tên khớp thì lấy tên dài nhất. Chỉ khớp tên đã có trong danh mục, không đoán; campaign đã ra sản phẩm theo luật cũ không đổi.
- **Cập nhật 01/12/2026 (người dùng: "Gán mã TAMVD cho Leader Tâm", chọn "Chỉ dòng ở Tổng hợp MKT"):** bảng Mã Ads cho gán mã cho Leader của Team. Leader có mã thì có dòng chi phí ở Tổng hợp MKT; không có tab nhân sự riêng và không vào xếp hạng nhân sự Ads. Mã Ads nhận cả chữ in hoa có dấu (ĐAIGG).
- Nút thị trường lấy theo dữ liệu ERP. Thị trường mới hiện theo mã của nó.

## Consequences

- Team mới chỉ cần nhập: token Facebook, MCC Google, khóa Webcake và tỷ giá tháng của loại tiền mới, nhập một lần.
- Chưa giải quyết:
  - Bộ lọc page trong tệp `WEBCAKE_PAGE_ACCESS_FILE` của worker lịch sử vẫn chỉ nhận một Team, áp cho khóa cá nhân cũ. Khóa Team ("Tạo Cấu hình API"), là đường cho Team mới, không bị lọc.
  - Lựa chọn trên form không ghi rõ phí ship (ví dụ "= 599 PHP") vẫn bị giữ để xác nhận giá.

## Kiểm chứng

- `crm_domain/test_brand_new_team_end_to_end.py`: một Team mới chỉ có token Facebook (USD và MYR), MCC Google, đơn MYR và tỷ giá MYR nhập một lần. Báo cáo phải có chi phí và doanh số. Một Team thứ hai sao chép y hệt phải ra cùng kết quả.
- Đóng GAP-1 và GAP-2 trong `test_team_onboarding_simulation.py`.
- `test_new_team_cost.py`: lịch đọc tự tạo, không tự tạo quy tắc, nguồn chung cũng có lịch.
