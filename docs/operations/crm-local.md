# MRECRM local — sử dụng và vận hành

## Lỗi proxy sau cập nhật frontend — 09/11/2026

Lần recreate frontend chỉ với compose.yaml đã bỏ biến VITE_CRM_PROXY_TARGET và mạng crm-bridge từ overlay CRM. Vite fallback tới 127.0.0.1:8010 bên trong container nên ECONNREFUSED; UI hiện lỗi chung, request chưa đến CRM. Base compose nay giữ target http://crm-backend:8000 và mạng crm-bridge. Dùng đủ file Compose hiện hành khi deploy; không remove-orphans. `python scripts/check_crm_frontend_compose.py` kiểm tra base, CRM và CRM + webhook mà không in secret. compose.crm.yaml bật MRERP_CRM_TEAM_READ_ACCESS cho backend local theo xác nhận mới; không cấp write grant cho Staff.

Kiểm chứng: 19 test ERP bridge/Team và 22 test CRM adversarial/scope đạt trên PostgreSQL QA. Context local sau restart: CEO MRE001 đọc 6 Team, MRE016/MRE049 viewer chỉ EDU, Leader MRE017 chỉ EDU; company-read Team UUID không cấu hình. API không phiên qua frontend trả 403 từ CRM, không còn proxy 500. Không đổi Order hoặc số liệu EDU.

Theo [ADR-0029](../decisions/0029-crm-local-orders-ads-cod.md), [yêu cầu](../product/crm-requirements.md) và [contract](../architecture/crm-contract.md). Chỉ development/test; chưa SSO hoặc triển khai production.

## Bắt đầu sử dụng

Mở `http://localhost:4173/crm` hoặc bấm MRECRM trong ERP. CRM có giao diện riêng, dùng phiên ERP hiện tại. Local nghiệp vụ bắt đầu trống; 60 đơn demo cũ không được nhập vào database này.

1. CEO đăng nhập ERP → **Admin Panel → Quyền MRECRM**. Cấp Leader, Kế toán hoặc Ads cho từng tài khoản. Quyền ERP không tự chuyển thành quyền CRM; migration chỉ bootstrap CEO hợp lệ đã có trong ERP. Khi tạo CEO mới, một CEO đang có quyền cấp grant CRM cho người đó.
2. Leader/Kế toán/CEO mở **Quản lý đơn hàng → Nhập Excel → Tải mẫu Excel**. Mẫu có sheet `Du lieu`, hướng dẫn, mã Team và mã nhân sự trong phạm vi hiện tại. Dùng mã, không ghép theo tên.
3. Điền dữ liệu → **Xem trước** → xem lỗi và thay đổi → **Xác nhận nhập**. File có lỗi không được nhập một phần. Một mã đơn cập nhật phải mang đủ mọi dòng sản phẩm của đơn đó. Không tạo lại mã mới khi nhập lại cùng nghiệp vụ.
4. **Quảng cáo** có mẫu chi phí riêng. Để trống mã nhân sự nếu là chi phí chung Team. Không tự phân bổ chi phí chung cho Ads.
5. **Thống kê → Cách tính** giải thích ngày lọc và các tỷ lệ. Giá trị đơn đã giao không phải tiền đã nhận. Chưa có lợi nhuận hoặc ROAS theo chiến dịch.
6. Kế toán/CEO vào **Đối soát COD**, nhập mẫu chuyển tiền, mở từng dòng và **Xác nhận khớp đơn** khi mã vận đơn + kho vận khớp duy nhất. Dòng chưa khớp vẫn ở Cần kiểm tra. Nếu sửa dòng đã xác nhận: nhập lại đúng mã, ghi lý do, kiểm tra rồi xác nhận lại.

Ads chỉ đọc đơn/chi phí được gắn mình trong Team hiện tại, không nhận tên/điện thoại/địa chỉ khách và không tải nguồn. Leader xem đối soát đã xác nhận của Team, không tự xác nhận COD. HR chưa được cấp CRM sẽ thấy thông báo quyền.

Các ô COD/phí trống là **chưa có dữ liệu**; nhập `0` khi chắc chắn không phát sinh. Tiền VND, tối đa hai chữ số thập phân. Giá trị đơn bằng tổng số lượng × đơn giá, làm tròn hai chữ số. Không cộng hai lần một đơn có nhiều dòng.

## Cài và khởi động local

Giữ `.env` ngoài Git; thêm `CRM_DB_PASSWORD` và `CRM_SECRET_KEY` ngẫu nhiên riêng. Không đổi mật khẩu DB đang dùng. Sao lưu ERP trước lần nâng cấp đầu:

```powershell
python scripts/local_ops.py snapshot
docker compose -f compose.yaml -f compose.crm.yaml build
docker compose -f compose.yaml -f compose.crm.yaml up -d db redis crm-db crm-redis backend
docker compose -f compose.yaml -f compose.crm.yaml exec -T backend python manage.py migrate --noinput
docker compose -f compose.yaml -f compose.crm.yaml run --rm --no-deps crm-backend python manage.py migrate --noinput
docker compose -f compose.yaml -f compose.crm.yaml up -d
```

Sau khi cài/migrate lần đầu, double-click `start-mrerp.bat` để bật lại cả ERP và CRM. Launcher không seed, reset dữ liệu hoặc tự migrate. CRM API ở loopback `8010`, frontend proxy `/api/v1/crm/`; PostgreSQL, Redis, media, worker và Beat CRM riêng. Không dùng `down -v` với môi trường cần giữ dữ liệu.

## File và backup

File nhập lưu private 90 ngày. Worker/Beat chạy `crm_domain.purge_sources`; chạy bù bằng `python manage.py purge_crm_sources` trong `crm-backend`. Task chạy lại an toàn, chỉ xóa file hết hạn; dữ liệu đã nhập, metadata và lịch sử được giữ. Không cần tải nguồn để xem dữ liệu sau 90 ngày.

Sao lưu CRM gồm PostgreSQL `mrecrm` **và** volume `mrecrm_media`, giữ trong kho backup có kiểm quyền. Đóng ghi CRM bằng cách dừng `crm-backend`, `crm-worker`, `crm-beat` trước khi chụp đồng bộ; bật lại sau khi hoàn tất. Công cụ `local_ops.py` hiện chỉ sao lưu ERP, **không bao gồm CRM**. Khi diễn tập phục hồi, dùng database và media khác; không restore đè môi trường đang dùng. Không lưu bản backup trong Git. Lịch backup ngoài máy và triển khai production chưa thuộc pilot này.

## QA riêng

`compose.crm-qa.yaml` dùng project, database, tài khoản DB, media và cổng QA riêng. Đảm bảo cổng 4197/8197/8198/5557/5558 đang trống; không trỏ QA vào 4173 hoặc link demo.

```powershell
python scripts/crm_qa.py prepare
python scripts/crm_qa.py backend
python scripts/crm_qa.py browser
python scripts/crm_qa.py stop
```

`prepare` tạo credential ngẫu nhiên trong `tmp/crm-qa/.env`, migrate QA và tạo tài khoản/file giả; không tác động ERP local. Browser test tự nhập dữ liệu giả trong QA. Các mẫu trống và workbook giả nằm ở `tmp/crm-qa/`; mẫu tải trong app luôn lấy danh mục hiện hành. Không dùng workbook HR/khách thật làm fixture. Nếu cập nhật source bind trên Docker Windows, restart frontend/backend QA để tránh Vite cache cũ.

Kết quả kiểm thử và giới hạn đo tải tại [báo cáo CRM](../archive/testing/mrecrm-qa-20261007.md); nghiệm thu nghiệp vụ vẫn dành cho Leader/Kế toán.

## Theo dõi bán hàng và hiệu suất tháng

Trong **Theo dõi bán hàng**, chọn **API trực tiếp** và Team/kỳ rồi bấm **Lấy dữ liệu mới** ngay thanh công cụ. **Xem tiến độ** mở chi tiết và các nút tạm dừng/tiếp tục. Khi công bố xong, báo cáo tải lại và ERP tự đồng bộ Ads/Test theo [luồng đồng bộ](ranking-sync-local.md). **Làm mới** chỉ đọc lại báo cáo đã lưu với cùng bộ lọc; nguồn Sheet vẫn cần nhập file khi có số liệu mới.

Theo [ADR-0031](../decisions/0031-crm-sales-performance.md), vào **Thống kê** và chọn một trong hai tab:

1. **Theo dõi bán hàng**: lọc ngày/Team/nhân sự; bảng Theo nhân sự giữ chi phí chung và đơn chưa phân công riêng. Chọn tên để mở các đơn được phép xem.
2. **Xếp hạng & hiệu suất**: chọn tháng, một Team và tiêu chí. CEO/Kế toán cần chọn Team; Ads chỉ xem Team hiện tại. Đây là tổng kết do Leader/CEO xác nhận, không phải phiếu KPI ERP.
3. Leader mở tên nhân sự để đặt mục tiêu xả tồn VND. Sửa mục tiêu cần lý do; tháng kết thúc chỉ CEO. Không tự tính 5%.
4. **Nhập tổng kết Excel → Tải mẫu → Xem trước → Xác nhận**. Mẫu có tháng, mã ERP và năm chỉ số. Xác nhận phát hành cho Team; preview không phát hành. Import thay mục tiêu cần lý do. Có lỗi phải sửa toàn file; conflict cần xem trước lại.
5. Các ô trống giữ thiếu dữ liệu, số 0 là số thật; lợi nhuận có thể âm. Xếp hạng đồng điểm, thiếu chỉ số không rank. Mở **Số CRM tự tính** để tham khảo nguồn riêng; chưa tự đối chiếu doanh số cá nhân/xả tồn/lợi nhuận.

Kế toán không nhập/chỉnh hiệu suất. Ads không xem chi tiết đơn/chi phí của đồng nghiệp, file nguồn hoặc PII khách dù xem tổng hợp Team. File tổng kết giữ 90 ngày, số liệu và lịch sử còn nguyên. Mẫu/dữ liệu giả ba Team chỉ tạo trong QA, không seed local/pilot.

Bằng chứng kỹ thuật và file mẫu QA: [báo cáo 08/10/2026](../archive/testing/crm-performance-qa-20261008.md). Trên local thật, tải mẫu trong tab hiệu suất để lấy danh mục mã đúng môi trường; file mang mã QA dùng riêng cổng 4197.
## Bảng Ads gộp local — 10/10/2026

Vào **Thống kê → Theo dõi bán hàng**, mặc định là **Bảng Ads theo ngày**. Mở Bộ lọc, chọn Team/nhân sự từ dropdown và kỳ báo cáo rồi Áp dụng. Dùng Trước/Sau hoặc ngày bắt đầu để chuyển cửa sổ; Hiển thị chọn 3/7 ngày hoặc toàn kỳ tối đa 31 ngày. Tổng kỳ giữ nguyên. Mật độ Gọn/Thoáng và Toàn màn hình hỗ trợ đọc bảng; Escape thoát toàn màn hình. Bấm tên đánh dấu nhóm bốn dòng; nút Xem đơn riêng chỉ có khi được phép. Bấm tỷ lệ để xem phép chia ở chân bảng.

Các bảng tổng hợp Nhân sự, Team, Ngày nằm trong dropdown Tổng hợp theo. Chế độ Xem số liệu mẫu chỉ ở development, không lưu dữ liệu vào CRM. Bảng lấy dữ liệu đã nhập; cần nhập/xác nhận tại Đơn hàng hoặc Quảng cáo để sửa số liệu nghiệp vụ, không nhập trực tiếp vào ô báo cáo.

## Nhập file công ty — 31/10/2026

Quản lý đơn hàng → Nhập Excel → chọn File đơn hàng công ty → XLSX → chọn múi giờ nguồn → Xem trước. Kiểm tra năm nhóm kết quả. Nếu chưa nhận diện mã nguồn, chọn nhân sự/Team rồi Xem trước lại. Lỗi ngày/điện thoại/sản phẩm cần sửa file nguồn. Xác nhận chỉ tạo các đơn sẵn sàng và lưu các dòng nghi trùng vào Cần kiểm tra. Bấm Cần kiểm tra để xem đơn liên quan, nhập lý do, Giữ là đơn riêng/Loại trùng. Số đơn cập nhật sau xử lý.

Múi giờ mặc định Việt Nam là giả định được duyệt, không tự suy từ mã điện thoại; chọn Philippines nếu nguồn thực sự ghi UTC+8. Không mặc định file mẫu phủ đủ ngày/tháng. Tiền chưa xác định hiện Chưa có dữ liệu. Xem số đơn theo ngày/nhân sự/Team/sản phẩm bằng mục tổng hợp dưới bộ lọc.

Trước migration 0016 sao lưu CRM DB/media và giữ image trước cập nhật. Triển khai backend/frontend; giữ schema additive khi rollback, không đưa backend cũ xử lý đơn tiền null. Không reset, seed hoặc cập nhật nguồn Sheet.


Triển khai giá combo theo ADR-0057: sao lưu CRM DB và media, chạy migration 0018, đưa backend/frontend tương thích lên local. Kiểm tra số accepted/pending không đổi, thống kê nguyên tệ và Order.value vẫn null cho nguồn công ty. Rollback bằng ảnh trước đó và giữ schema pricing; không reverse migration sau khi đã sửa giá.

## Vận hành đối chiếu tỷ lệ — 11/11/2026

Theo ADR-0060, không dùng `webhook đã nhận` hoặc `CPQC reload 100%` làm bằng chứng đủ doanh số. Quản trị yêu cầu API reconciliation theo Team/kỳ; worker `process_webcake_history --loop` ưu tiên history đang chạy, sau đó đọc đối chiếu, không nhập đơn. Cần quyền đọc đúng workspace Webcake trong cấu hình history riêng. Không yêu cầu Sheet/Apps Script.

`page_access_unverified`: chưa chứng minh đọc được mọi page cấu hình; `order_not_received`: nguồn có đơn chưa có ở CRM; `order_pending`: đơn còn chờ quyết định; `order_amount_mismatch`: giá/ship khác; `crm_order_missing_at_source`: CRM có đơn mà nguồn quét không thấy; `day_in_progress`: chưa có cửa sổ ngày hoàn chỉnh; `orders_changed_after_check`: cần đối chiếu lại sau thay đổi ledger. Không sửa tổng tiền để bỏ lỗi. Dữ liệu khách trong staging chỉ nằm DB riêng; kết quả hoàn tất bỏ tên, điện thoại, địa chỉ, giữ định danh và hash. API trạng thái/log không xuất thông tin khách.

Trước migration 0040 sao lưu DB/cấu hình; triển khai backend và worker webhook/history cùng image, frontend chỉ đổi hiển thị zero. Không thay Facebook worker/Beat/reader. Migration độc lập 0038, hợp nhánh 0039 attribution bằng merge0041 trên checkout có nhánh đó; không deploy attribution kèm theo. Rollback image cũ, giữ bảng đối chiếu bổ sung và đơn mới, không restore đè DB.

Nghiệm thu triển khai 11/11/2026: candidate độc lập đạt 99 kiểm thử PostgreSQL; UI giả lập xác minh ngày/tổng kỳ ở ba trạng thái 0%, trống, 30%. Build frontend từ source bản đang chạy, chỉ đổi CRMAdsLedger. VPS API/worker webhook/history `mrecrm-vps:reconciled-ratio-20261111`, frontend `mrerp-frontend:reconciled-ratio-20261111`; migration0040 đã áp dụng, backup tại thư mục triển khai reconciliation-20261111/release trên VPS. Đối chiếu trước/sau từng nhân sự/ngày/Team/kỳ giữ 222 đơn, 99.047.200 VND doanh số, 375.324.075 VND CPQC; full-row hash của 272 Order và222 WebcakeReportOrder không đổi, blacklist không đổi. MRE0 đọc bảng và API trạng thái thành công, tỷ lệ chưa đối chiếu để trống. Các con số này là snapshot thời điểm triển khai, không phải xác nhận đủ nguồn thực tế.

Chưa chạy nguồn đối chiếu thật trong đợt triển khai này: phối hợp chờ nhánh xử lý attribution và bổ sung lịch sử hoàn tất để không chạy chồng. Chat xử lý scheduler đã thay riêng worker/Beat bằng facebook-recovery-20261111 trong cùng thời gian; kiểm tra container thay đổi xác nhận chỉ hai dịch vụ đó, reader/DB không thay. Không restore database. Sau khi nhập bù, người vận hành yêu cầu API reconciliation, đọc lý do từng ngày; không đổi cờ bằng tay để hiện %.
