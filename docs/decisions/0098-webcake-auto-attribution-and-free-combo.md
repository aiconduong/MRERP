# ADR-0098: Đơn Webcake ghi theo mã Ads trong form, form trống mã thì tự loại; combo ghi tự do vẫn được đọc

- Status: `Accepted`
- Date: `2026-11-19`
- Deciders: Người dùng chốt ngày 19/11/2026, theo thứ tự:
  - "mục tiêu là phải tự động hóa toàn bộ quy trình, càng ít thứ phải kiểm tra vì mục tiêu của chúng ta là thay thế sheet";
  - "THEANH KHÔNG CHẠY ADS, vì anh ta là lead nên có điều đấy thôi, 2 đơn kia của ĐẠTNT";
  - chọn "Theo mã trong form" cho đơn có mã form khác người chạy quảng cáo;
  - "trường hợp mà trống form ads chính là vì ads chưa điền cái này, chúng ta cũng sẽ làm y hệt sheet đó là ads tự chịu mất đơn này. đảm bảo cho tôi hệ thống CRM phải tự nhận diện được các quy tắc này thay vì agent như bạn hay con người như tôi phải duyệt tay".
- Related source of truth: [Yêu cầu CRM](../product/crm-requirements.md), [CRM contract](../architecture/crm-contract.md)
- Related open decision: `Không có`
- Supersedes: một phần [ADR-0074](0074-webcake-order-ads-attribution.md) (đơn lệch phải chờ người duyệt) và một phần [ADR-0085](0085-auto-resolve-order-review.md) (đơn lệch chờ chọn nhân sự; mã form chỉ dùng khi không đọc được quảng cáo)
- Superseded by: `Không có`
- Status rationale: Ngày 19/11, so từng đơn EDU giữa Sheet và CRM cho thấy số đơn từ 01/11 đến 18/11 khớp nhau. Phần CRM thấp hơn đến từ các đơn CRM giữ chờ duyệt:
  - đơn sản phẩm mới mà CRM chưa đọc được combo;
  - đơn có mã trong form khác người chạy quảng cáo;
  - đơn form không có mã Ads.
  Bản đầu của ADR này gán đơn lệch cho người chạy quảng cáo. Cách đó sai trong trường hợp chiến dịch mang tên Leader (THEANH, không chạy Ads), nên người dùng chốt lại: theo mã trong form.

## Decision

**1. Người nhận đơn là mã Ads trong form.**
- Mã Ads đọc ở ô `radio_input_3`, `ads` hoặc `marketer` (form Trend, người dùng duyệt 25/11), ở gốc form hoặc trong `radio`. Hai ô ghi hai mã khác nhau thì đơn giữ chờ (`conflicting_ads_code`).
- Mã khớp người theo mã Ads trong ERP, mã trong CPQC, hoặc **bảng mã Google Ads của Team trong CRM** (ADR-0096; người dùng duyệt 25/11 "Có, nhận luôn", ví dụ TULT của Team Trend). Chỉ nhân sự đủ điều kiện của chính Team; mã thuộc hai người thì không đoán.
- Form có mã khớp đúng một nhân sự đủ điều kiện trong Team thì đơn ghi cho người đó. Không xét quảng cáo thuộc ai, kể cả khi không đọc được Facebook hoặc Facebook lỗi tạm thời.
- Người duyệt đã chọn nhân sự trên cùng căn cứ thì lựa chọn đó được ưu tiên. Căn cứ đổi thì lựa chọn cũ bỏ.
- **Ô mã Ads tên lạ (người dùng duyệt 25/11 "Sửa cả 4"):** nếu ba ô quen không có mã, CRM tìm trong mọi ô của form một giá trị **trùng đúng** mã Ads của nhân sự trong Team (không phân biệt hoa thường, khoảng trắng). Một mã thì ghi như mã form. Hai mã khác nhau thì giữ chờ (`conflicting_ads_code`), không tự loại. Chữ tự do như "Buy 1 PCS = 599 PHP" không bao giờ bị đọc thành mã.
- **Team chưa có cấu hình giá trên máy chủ (cùng ngày):** đơn PHP được đọc giá theo cách chung như EDU (không có tên sản phẩm riêng). Đọc không chắc thì giữ chờ `team_mapping_unavailable` và tự thử lại, không tự loại. Đơn VND giữ cách cũ.
- **Tiền tệ chưa hỗ trợ (THB, MYR…) hoặc thiếu tiền tệ:** đơn giữ chờ và tự thử lại mỗi giờ, để khi đã bổ sung tỷ giá hoặc cấu hình thì đơn tự vào, không ai phải bấm.
- Kiểm bằng `test_new_team_no_code_change` (mô phỏng Team mới không ai sửa code).
- **Form trống mã Ads:** đơn tự loại với lý do `ads_code_missing_excluded` ("Tự loại: form thiếu mã Ads"). Không ai được tính, giống Sheet: nhân sự Ads tự chịu mất đơn.
- **Form có mã nhưng không khớp ai** (gõ sai, hoặc ERP chưa gắn mã cho nhân sự): đơn giữ chờ và tự thử lại mỗi giờ. Khi ERP gắn mã, đơn tự được ghi. Không gán cho người khác.
- Đơn trùng và số trong blacklist vẫn bị loại trước (ADR-0085).

**2. Combo ghi tự do vẫn được đọc.**
- Khi không lựa chọn nào khớp mẫu "Buy …" đã biết, CRM nhận **đúng một** lựa chọn có giá PHP rõ ràng và phí ship rõ ràng (gồm cả miễn ship) làm món khách mua.
- Tên sản phẩm lấy theo thứ tự:
  - các tựa trong `"…"` hoặc `<…>` của chính lựa chọn đó;
  - nếu lựa chọn không có tựa: các tựa trong `"…"` hoặc `<…>` ở lựa chọn khác của cùng form;
  - nếu vẫn không có: nhãn combo, đánh dấu `product_unidentified`.
- Các trường hợp vẫn giữ chờ: hai lựa chọn có giá, giá mơ hồ, thiếu ship, hoặc tiền khác PHP.

**3. SĐT giả tự loại.** Số có 9 chữ số cuối là một chữ số lặp lại (`999999999`) hoặc dãy `123456789`/`987654321` bị loại với lý do "SĐT sai", như Sheet. Trên dữ liệu EDU đến 19/11, luật này chỉ trúng một đơn thử, và Sheet cũng không có đơn đó.

**4. Đối chiếu định kỳ với API Webcake.**
- Mỗi giờ, worker lịch sử tự chạy lượt "Nhập bù" cho hôm qua và hôm nay, bỏ 5 phút gần nhất để webhook xử lý. Đơn CRM chưa nhận được thì được nhập rồi đi qua đúng các luật webhook: mã form, trùng, blacklist, SĐT giả. Các ngày còn lấy từ Sheet được bỏ qua.
- Chỉ bật khi đặt `WEBCAKE_AUTO_RECONCILE=1`, và token trong `config-private/webcake-history/config.json` phải đọc được mọi page của tổ chức. Token hiện tại chỉ thấy các page test.
- Đơn đã ghi mà Webcake chuyển sang trạng thái 4, 5, 6 hoặc 15 được ghi vào Audit `webcake_reconcile.import`. Đơn chỉ bị loại ("Tự loại: Webcake đã huỷ đơn") khi `WEBCAKE_RECONCILE_DROP_STATUSES` liệt kê trạng thái đó, sau khi đã đối chiếu ý nghĩa từng trạng thái với Sheet.

**Không đổi luật trùng.** Ngày 19/11 đã thử luật "cùng SĐT cùng ngày là trùng". Luật đó sẽ loại thêm 89 đơn từ 11/11 đến 19/11, trong khi Sheet có nhiều dòng cùng SĐT trong ngày (ví dụ 3 dòng của một số ngày 12/11). Vì vậy giữ luật cũ: cùng SĐT, cùng sản phẩm, cùng ngày. Khi hai đơn đến cùng một thời điểm, đơn có mã Webcake nhỏ hơn được giữ.

## Consequences

- Màn hình "Lệch nhân sự Ads" không còn đơn mới. Đơn chỉ còn chờ khi mã trong form chưa khớp ai, và những đơn này tự thử lại.
- Số của từng nhân sự theo đúng mã họ đặt trên form, như Sheet. Chi phí CPQC vẫn tính theo tên chiến dịch (không đổi trong ADR này).
- Không có migration. Các đơn EDU đã ghi theo bản đầu của ADR này được sửa lại một lần, có Audit `webcake_reporting.reassign` hoặc `webcake_webhook.decision`.
- Test:
  - `test_webcake_order_attribution`: lệch thì theo mã form; chiến dịch mang tên Leader; form trống mã thì tự loại; mã lạ thì tự thử lại; Facebook lỗi không giữ đơn có mã;
  - `test_webcake_team_mapping.test_freely_worded_priced_choice_is_read`.
