# JD tĩnh trên ERP local

Theo [ADR-0053](../decisions/0053-static-jd-on-erp-careers.md) và [ADR-0054](../decisions/0054-static-jd-catalog-for-new-openings.md), MRERP Recruitment phục vụ layout HR từ catalog riêng và giữ API nhận CV/pipeline. Thư viện hiện có 26 JD; chuẩn bị template không đồng nghĩa tự xuất bản tin.

## Dữ liệu và cấu hình

- Registry thật: `config-private/recruitment-static/registry.json`. Registry v2 gồm `openings` tương thích và `templates` theo URL nguồn. Mỗi template có key, title, plaintext tương thích và SHA-256 của năm file `index.html`, `jd.css`, `apply.js`, `cover.webp`, `logo.webp`, không có CV/credential.
- Backend và frontend Compose mount root này read-only vào `/run/recruitment-static`; `MRERP_STATIC_JD_ROOT` chỉ tới root đó. Backend bật `MRERP_RECRUITMENT_STATIC_REQUIRED=true`: chưa có template thì không gửi/duyệt tin JD mới. Root cấu hình thiếu registry hoặc checksum sai thì frontend không khởi động. Catalog rỗng v2 cho môi trường mới là `{"version":2,"openings":[],"templates":[]}`; không dùng thay catalog đang hoạt động. Không sao chép snapshot thật sang môi trường khác khi chưa được phép.
- Chạy frontend trực tiếp từ source tự tìm root `config-private/recruitment-static` ngoài frontend; root mặc định chưa có thì giữ các tin theo SPA cũ. Không đặt snapshot thật trong `public/` hoặc source. Đầu ra bản thử cũ đã chuyển vào `tmp/jd-static-trial/legacy-public/`; Docker ignore loại đường dẫn public thử cũ khỏi image mới.
- Snapshot được đọc và kiểm hash khi frontend khởi động; backend kiểm cùng catalog và fail-closed khi lỗi. Khởi động lại backend/frontend sau khi thay registry/file đã kiểm tra, không hot-edit một file đang phục vụ.

## Chuẩn bị hoặc cập nhật JD

Người vận hành chuẩn bị bản copy định dạng đã được HR duyệt, tải ảnh bìa và ghi metadata title/căn lề/kích thước/crop vào staging ngoài Git. Đối chiếu source token, clipboard rich/plain và toàn bộ text trước/sau sanitize. Không tự viết lại JD hoặc ghi URL ảnh có token vào Git/log công khai. Dùng cấu trúc `clipboard.json`/`metadata.json` như builder yêu cầu.

Chạy `python scripts/build_static_jd_catalog.py --raw RAW_DIR --existing config-private/recruitment-static --output NEW_STAGING_DIR`; output phải chưa tồn tại. Builder giữ các entry cũ, cập nhật template cùng nguồn, giữ nguồn cũ khi Document đổi URL; tối ưu ảnh và checksum. Initial v1 → v2 giữ layout tin đầu tiên. Kiểm toàn văn/bảng/ảnh, desktop/mobile và form bằng API giả hoặc DB test. Không tự tạo/duyệt tin hay gửi CV giả vào DB đang dùng.

`scripts/install_static_jd.py` nhận `--snapshot PATH --root config-private/recruitment-static --backup backups/static-careers --slug SLUG --api-target http://127.0.0.1:8000`. Công cụ chỉ đọc API public ERP; tin chưa được công khai hoặc JD không còn hợp lệ thì không cài. Nó giữ nguyên text/layout, đổi đường dẫn asset sang cùng origin, tạo checksum/registry và sao lưu dữ liệu cũ nếu có. Không duyệt hoặc đổi trạng thái tin. Kiểm source URL đúng, backup và diff trước khi cập nhật.

Sao lưu toàn root/registry và tag image hiện hành. Copy asset hoàn chỉnh trước, thay registry cuối cùng rồi restart backend/frontend bằng Compose với `compose.yaml`, `compose.crm.yaml`, `--no-deps --no-build`. Không reset/seed/migrate DB. Đợt 26/10 dùng overlay phạm vi hẹp trên đúng image đang chạy, giữ các sửa đổi khác trong workspace ngoài runtime.

Kiểm options/preview và tin public hiện có. HR tạo/gửi/duyệt tin bình thường: web server tự chọn template theo `jd_url`, không cài riêng từng slug. `build_static_jd_trial.py`/`install_static_jd.py` vẫn hỗ trợ snapshot riêng để tương thích; luồng tin mới cần template v2. Thêm hoặc sửa JD nguồn cần xuất lại rồi restart, chưa có luồng HR tự cập nhật hoặc tự đồng bộ Lark. Cập nhật catalog không tự ghi đè plaintext snapshot của tin đã duyệt.

## Kiểm tra

Mở tin từ danh sách tuyển dụng, reload link trực tiếp, bấm Ứng tuyển và kiểm cả desktop/mobile. Tin tĩnh có sáu request trình duyệt (HTML, CSS, JS, hai ảnh, API kiểm tin), không iframe/Lark/HMR/React. Registry/index không đọc được qua route asset hoặc Vite filesystem. Thử các trường hợp tin đóng/ẩn nguồn/API lỗi bằng fixture, không thay trạng thái tin thật hoặc gửi CV giả vào DB đang dùng.

Máy chủ gọi API public trước HTML và mỗi asset, không cache quyền/trạng thái, không dùng session CEO. Những GET nội bộ giữa web server và backend không nằm trong sáu request trình duyệt; vẫn cần tính tới tải backend nếu rollout diện rộng. Nếu API lỗi, trang tin trả 503, các màn hình ERP khác giữ luồng của chúng. Không tự phục vụ snapshot bỏ qua backend khi mất kết nối.

Preview `/recruitment/jd-preview/{document_id}` chỉ dùng trong ERP, chuyển cookie người xem tới metadata API cùng backend. Mỗi HTML/asset kiểm account/employment, capability tạo tuyển và quyền Documents. Preview không có form/script ứng tuyển. Không dùng tài khoản CEO/service hoặc token URL. JD chưa có template không fallback iframe Lark; tin legacy không gắn JD giữ luồng riêng.

## Quay lui đợt 26/10

Rollout thư viện: tag trước là `mrerp-backend:before-jd-catalog-20261026`, `mrerp-frontend:before-jd-catalog-20261026`; tag sau là `jd-catalog-20261026` cho cả hai image. Backup root/registry tại `backups/jd-catalog-20261026/`; receipt/hash/QA ở `tmp/jd-catalog-20261026/` (không Git).

Quay về v1 cần phục hồi registry/root từ backup cùng cả hai image trước, rồi recreate backend/frontend bằng `--no-deps --no-build`. Frontend v1 không đọc registry v2, vì vậy phục hồi data và image cùng nhau. Giữ DB/media/worker/beat hiện hành. Bản một JD trước đó có tag `before-static-careers-20261026`/`static-careers-20261026` riêng, không nhầm với rollout thư viện.

[Bằng chứng một JD và phép đo trước/sau](../archive/testing/static-careers-qa-20261026.md). [Kiểm chứng thư viện](../archive/testing/static-jd-catalog-qa-20261026.md).
