# Đo tải các tab Báo cáo chi phí trên production, 26/11/2026

Người dùng yêu cầu trực tiếp: đo thời gian phản hồi khi nhiều người cùng bấm liên tục các tab báo cáo của một Team, trên production, **không thêm, sửa hay xóa dữ liệu**.

## Môi trường

- Production `https://mrecom.vn` (VPS 103.82.23.228, 4 CPU, 7,7 GB RAM).
- `crm-backend` image `mrecrm-vps:sweep-20261126`, gunicorn **3 worker**.
- Dữ liệu thật của Team EDU, kỳ 01–30/11/2026.
- Có người dùng thật cùng lúc (đơn Webcake vẫn vào trong lúc đo).

## Kịch bản

- Mỗi phiên ảo lặp vòng qua **10 tab**: Tổng hợp MKT, Tổng hợp sản phẩm, và 8 tab nhân sự (TRUNGHM, LINHTX, DATNT, LUYENEDU, DIEPEDU, TRUONGEDU, VIETEDU, DUONGEDU).
- Mỗi lần "bấm" gửi song song đúng hai lệnh mà giao diện gửi:
  - Tổng hợp MKT: `GET /api/v1/crm/reports/?tab=sales…` và `GET /api/v1/crm/reports/freshness/…`.
  - Sản phẩm, nhân sự: `GET /api/v1/crm/reports/products/?employee=<uuid|rỗng>&tab=products…` và `…/freshness/…`.
- Nghỉ 0,2 giây giữa hai lần bấm. Chỉ có lệnh GET.
- Tất cả phiên dùng **chung một phiên đăng nhập CEO**, chạy từ một tab trình duyệt (HTTP/2 tới Caddy). Thời gian đo gồm cả đường mạng từ máy người dùng tới VPS.
- **Điểm dừng:** p95 > 15 giây hoặc tỷ lệ lỗi > 5%.

## Kết quả (thời gian một lần bấm tab, phía người dùng)

| Nấc | Thời lượng | Số lần bấm | Bấm/giây | Lỗi | Tất cả p50 / p95 / max | Tổng hợp MKT p50 / p95 | Sản phẩm + nhân sự p50 / p95 |
|---|---|---|---|---|---|---|---|
| 1 phiên | 30 giây | 31 | 1,03 | 0 | 0,76 / 0,92 / 1,1 giây | 0,65 / 0,75 giây | 0,78 / 0,85 giây |
| 10 phiên | 65 giây | 112 | 1,71 | 0 | 5,5 / 8,5 / 9,0 giây | 0,87 / 1,3 giây | 5,7 / 8,7 giây |
| 25 phiên | 45 giây | 77 | 1,73 | 0 | **13,9 / 15,6 / 16,4 giây** | 1,2 / 5,4 giây | 14,1 / 15,6 giây |
| 50 phiên | **không chạy** | | | | | | |

Nấc 25 vượt điểm dừng (p95 15,6 giây), nên nấc 50 không chạy.

## Phía máy chủ (nhật ký gunicorn)

- Một lần tải `reports/products/`: p50 khoảng 0,72 giây, p95 khoảng 1,0–1,1 giây, **không đổi theo số phiên**.
- `reports/freshness/` (gửi kèm mỗi lần bấm): p50 0,55 giây.
- Tổng hợp MKT (`reports/?tab=sales`): p50 0,59 giây.
- CPU cao nhất: `crm-backend` 162%, `crm-db` 88%, tải trung bình 1 phút của máy khoảng 3,2 trên 4 CPU. RAM còn dư (2,8/7,9 GB).

## Đọc kết quả

- **Không có lỗi** ở mọi nấc. Máy chủ không từ chối hay hỏng, chỉ chậm dần.
- Thời gian máy chủ tính một báo cáo không đổi. Phần chậm thêm là **xếp hàng**: chỉ có 3 worker, mỗi lần bấm tốn khoảng 1,3 giây worker (báo cáo cộng freshness), nên trần là khoảng **1,7 lần bấm mỗi giây** cho cả hệ thống, dù có bao nhiêu người.
- Theo trần đó, thời gian chờ ≈ số phiên ÷ 1,7. Ước tính cho **50 phiên bấm liên tục: khoảng 29 giây mỗi lần bấm**. Đây là ước tính theo mô hình, **chưa đo**.
- Tab Tổng hợp MKT nhanh hơn hẳn (có bản tính sẵn), nhưng vẫn phải xếp chung hàng nên p95 lên 5,4 giây ở nấc 25.

## Giới hạn

- Một phiên đăng nhập, một máy khách. Không đo nhiều tài khoản khác nhau hay nhiều Team cùng lúc.
- Bấm liên tục 0,2 giây là mức nặng hơn người thật (người thật đọc bảng vài giây rồi mới bấm tiếp).
- Không đo thời gian vẽ bảng trên trình duyệt.
- Lượt đo ngắn (30–65 giây), số mẫu nhỏ; p95 chỉ mang tính định hướng.

## Hướng cải thiện đã làm (cùng ngày, người dùng: "làm cả 3")

1. **Thêm worker:**
   - `crm-backend` từ 3 lên 6 worker, giới hạn CPU từ 2 lên 3.
   - `backend` (ERP, nơi CRM hỏi quyền ở mọi yêu cầu) từ 2 lên 4 worker, giới hạn CPU từ 1 lên 1,5.
   - Sửa trong `compose.vps-4c8g.yaml` trên VPS.
2. **Lệnh kiểm độ mới nhẹ hơn** và 3. **báo cáo sản phẩm theo nhân sự trả nhanh khi bấm lại:**
   - `report_microcache.py` trả lại câu trả lời của cùng yêu cầu trong 10 giây.
   - Khóa gồm đường dẫn, mọi tham số, toàn bộ phạm vi quyền ERP của người xem, và dấu dữ liệu (`data_stamp` của `report_warm` cộng lượt đọc Google, mã Ads).
   - Vì vậy dữ liệu mới công bố không bị che; các test "hiện dữ liệu mới ngay" vẫn đạt (231 test).
   - Bản tính sẵn theo từng nhân sự thật ra đã có (`report-warmer` làm nóng các trang vừa xem). Phần chậm còn lại là bước dò dữ liệu mỗi lần đọc, nay được bỏ qua khi bấm lại.
   - Image `mrecrm-vps:perf-20261126` (FROM `sweep-20261126`). Rollback: `backup-perf-20261126/rollback.sh`.

## Đo lại sau khi sửa (cùng kịch bản)

| Nấc | Bấm/giây | Lỗi | Tất cả p50 / p95 | Sản phẩm + nhân sự p50 / p95 | So với trước |
|---|---|---|---|---|---|
| 1 phiên | 1,07 | 0 | 0,67 / 0,88 giây | 0,68 / 0,86 giây | như cũ (giới hạn bởi mạng và bước hỏi quyền ERP) |
| 10 phiên | 3,3 | 0 | **2,8 / 3,8 giây** | 2,9 / 3,9 giây | trước 5,5 / 8,5 giây; số lần bấm xử lý gần gấp đôi |
| 25 phiên | 2,7 | 0 | 9,1 / 12,0 giây | 9,2 / 12,1 giây | trước 13,9 / 15,6 giây |
| 50 phiên | 2,4 | 0 | 14,7 / 28,9 giây | 17,7 / 28,9 giây | trước không chạy |

Phía máy chủ sau khi sửa:
- Báo cáo sản phẩm p50 0,38 giây (trước 0,74); kiểm độ mới p50 0,30–0,35 giây (trước 0,57).
- Phần sàn còn lại chủ yếu là bước CRM hỏi ERP về quyền ở mỗi yêu cầu, khoảng 0,25–0,3 giây.

## Đo bằng bộ tạo tải riêng (Web Worker, giả lập người xem khác nhau), 11:23–11:26

- Bộ tạo tải chạy trong Web Worker, nên không bị trình duyệt hãm như tab ẩn.
- Mỗi phiên ảo có khóa nhớ tạm riêng: `_u=<n>` trên freshness, `tab=products~u<n>` trên báo cáo sản phẩm (`tab` không thuộc khóa của bản tính sẵn Team). Nhờ vậy giống nhiều người xem khác nhau dùng chung bản tính sẵn của Team.
- Vẫn một tài khoản CEO.

| Nấc | Bấm/giây | Lỗi | Tất cả p50 / p95 / max | Tổng hợp MKT p50 / p95 | Sản phẩm + nhân sự p50 / p95 |
|---|---|---|---|---|---|
| 10 phiên | 3,15 | 0 | 3,0 / 5,1 / 6,2 giây | 3,0 / 6,2 giây | 3,2 / 5,1 giây |
| 25 phiên | 1,66 | 0 | **14,4 / 32,5 / 45,4 giây** | 31,8 / 45,4 giây | 14,0 / 15,9 giây |
| 50 phiên | không chạy (25 đã vượt xa điểm dừng) | | | | |

Phía máy chủ ở nấc 25:
- CRM xử lý khoảng 240–250 yêu cầu/phút (khoảng 4/giây).
- Thời gian xử lý tăng: báo cáo sản phẩm p50 1,0 giây, freshness p50 0,63 giây.
- CPU cao nhất: CRM 212% (giới hạn 300%), crm-db 114% (giới hạn 150%), ERP 93% (giới hạn 150%), tải 4,26 trên 4 CPU.
- Không lỗi, không OOM, không restart.

**Kết luận:** khi nhiều người khác nhau cùng xem, giới hạn là **CPU của cả máy 4 vCPU** (CRM, ERP, hai database và các worker nền dùng chung). Giới hạn đó tương đương khoảng 4 yêu cầu báo cáo/giây, tức khoảng 2 lần bấm tab/giây cho toàn hệ thống. 25 người bấm liên tục 0,2 giây là gấp nhiều lần mức đó, nên thời gian chờ tăng theo hàng đợi.

Muốn chịu được 25–50 người bấm liên tục cần một trong các hướng:
1. Máy nhiều CPU hơn, hoặc tách database ra máy riêng.
2. Giảm truy vấn nặng mỗi báo cáo (phiên backup ghi nhận mỗi báo cáo quét toàn bảng `campaignrecognition`).
3. Nhớ tạm kết quả hỏi quyền ERP trong vài giây. Hướng này là thay đổi bảo mật, cần ADR.

## Giảm truy vấn nặng (người dùng: "Giảm truy vấn nặng"), 11:35–11:50

Đo từng truy vấn của một lần đọc báo cáo sản phẩm đã có bản tính sẵn: khóa của bản tính sẵn kéo toàn bộ khoảng 5.400 đơn trong tháng (`WebcakeReportOrder` kèm phí ship đọc từ JSON đơn nguồn) về Python, mất khoảng 0,11 giây SQL cộng 0,2–0,3 giây giải mã JSON và băm, chỉ để tạo khóa.

Đã sửa trong `report_cache.py`:
- `sales_fingerprint` để PostgreSQL tự băm đúng các cột đó: `md5(string_agg(row_to_json(...)))`, trả về số dòng và một chuỗi băm.
- Database khác (test SQLite) giữ danh sách như cũ.

Test:
- 3 test mới chứng minh khóa đổi khi bất kỳ trường tính toán nào của bất kỳ đơn nào đổi, hoặc khi thêm hay xóa đơn. Chạy trên Postgres tạm cô lập trên VPS.
- 9 test khác trượt trên Postgres, và trượt y hệt trên image đang chạy trước khi sửa (`test_cpqc` ×5, `*statistics_cache*`, `*standard_api*`), nên không do thay đổi này.

Image `mrecrm-vps:fp-20261126` (FROM `perf-20261126`). Rollback: `backup-fp-20261126/rollback.sh`.

Kết quả:
- Một lần đọc qua bản tính sẵn (bỏ qua bản nhớ tạm 10 giây): 0,59 giây xuống 0,24–0,45 giây.
- Phần SQL của khóa xấp xỉ câu cũ, khoảng 0,15 giây, vì vẫn phải đọc JSON của các đơn. Nên không đẩy thêm tải sang database.
- Số liệu báo cáo không đổi: bản tính lại hoàn toàn khớp bản đọc qua bộ nhớ tạm (2.332 đơn, 936.798.480 đ, chi phí 324.264.412,5 đ).

Đo lại bằng bộ tạo tải riêng (người xem khác nhau):

| Nấc | Bấm/giây | Lỗi | p50 / p95 / max — trước | p50 / p95 / max — sau |
|---|---|---|---|---|
| 10 phiên | 3,2 | 0 | 3,0 / 5,1 / 6,2 giây | **2,7 / 4,8 / 6,0 giây** |
| 25 phiên | 3,0 (trước 1,66) | 0 | 14,4 / 32,5 / 45,4 giây | **4,1 / 16,0 / 17,3 giây** |
| 50 phiên | không chạy (p95 ở nấc 25 vẫn trên 15 giây) | | | |

Còn lại: freshness vẫn khoảng 0,3–0,6 giây mỗi lần (trong đó 0,25–0,3 giây là bước hỏi quyền ERP), và phần tạo lại báo cáo khi có dữ liệu mới (khoảng 3 giây mỗi tab, chủ yếu Python, cộng truy vấn `campaignrecognition` 0,12 giây ×2) vẫn chạy mỗi khi có đơn mới.

Lượt đo ở mục trên (một tab trình duyệt): **kết quả nấc 25 và 50 phiên không phản ánh giới hạn máy chủ.** CRM chỉ nhận khoảng 5 yêu cầu/giây ở cả 3 nấc (300, 251, 279 yêu cầu/phút), mỗi yêu cầu khoảng 0,37 giây, tức 6 worker chỉ bận khoảng 30%. Giới hạn nằm ở công cụ đo: một tab trình duyệt (tab ẩn bị trình duyệt hãm hẹn giờ). Muốn đo đúng 25–50 phiên cần một bộ tạo tải riêng, ví dụ `scripts/crm_performance_load.cjs` chạy với tài khoản thử, nhiều phiên đăng nhập khác nhau.

## Tạo lại báo cáo khi có đơn mới (người dùng: "Làm tiếp"), 11:55–12:10

Đo một lần tính lại báo cáo sản phẩm của một nhân sự trên production, bỏ qua mọi bộ nhớ tạm, chỉ đọc. Mất khoảng 2,1–3,3 giây, gồm:
- bản cả Team khoảng 2 giây (chi phí Facebook, doanh số Webcake, gán sản phẩm, lịch sử Sheet), dùng chung cho mọi tab nhân sự;
- bản của nhân sự khoảng 0,5 giây;
- tạo khóa bộ nhớ tạm khoảng 0,5 giây. Khóa được tạo hai lần, một cho tab và một cho bản cả Team, mỗi lần đọc lại cùng các bảng.

Đã sửa 3 chỗ:
- `report_cache.py`: trong một lượt đọc, tức cùng một ảnh chụp database, mỗi tra cứu để tạo khóa chỉ chạy một lần: công bố, tài khoản, Google, tỷ giá, mã Ads, trang Webcake, băm đơn.
- `product_mapping.load_catalog`: danh mục sản phẩm chỉ dựng một lần trong một lượt đọc, thay vì 5 lần.
- `product_report.sales_rows`: chỉ đọc 3 khóa phí ship của đơn gốc, như `apply_report_sales`. JSON đầy đủ của đơn gốc chỉ đọc cho đơn không có bản ghi webhook.

Kiểm chứng:
- 8 test mới (`test_report_request_memo.py`, `test_product_sales_rows.py`). Các test này qua trên SQLite và trên Postgres tạm trên VPS.
- Trên Postgres, 14 test trượt y hệt trên image cũ `fp-20261126`: `test_cpqc` ×5, cộng các bản kế thừa của chúng và `*statistics_cache*` / `*standard_api*`. Các test này trượt sẵn, không do thay đổi này.
- Bộ test đầy đủ trên SQLite: 1.420 test, 3 lỗi. Cả 3 lỗi cũng xảy ra với code đang chạy: lỗi số thập phân và lỗi khóa bảng của SQLite.
- Trên production, tính 6 báo cáo sản phẩm bằng code cũ và code mới trên cùng dữ liệu: kết quả giống từng byte, cả trước khi deploy lẫn sau khi deploy.

Kết quả một lần tính lại, cùng máy, cùng lúc, mỗi báo cáo 4 lần: trung bình khoảng 3,2 giây xuống 2,8 giây, tức nhanh hơn khoảng 12–15%. Phần còn lại là tính toán Python rải ở nhiều bước, mỗi bước 0,1–0,3 giây, không có điểm nghẽn đơn lẻ.

Image `mrecrm-vps:memo-20261126` (FROM `fp-20261126`), lên lúc 11:58. Rollback: `backup-memo-20261126/rollback.sh`. Phiên backup sau đó deploy `detail-20261126` rồi `detail2-20261126` (FROM memo), vẫn giữ đúng 3 file này. Hai lần khởi động lại đó trùng lúc đo, làm một lượt đo dính 502 nên đã bỏ lượt đó.

Đo lại bằng bộ tạo tải riêng, sau khi máy ổn định:

| Nấc | Bấm/giây | Lỗi | p50 / p95 / max — trước (11:45) | p50 / p95 / max — sau (12:06–12:09) |
|---|---|---|---|---|
| 10 phiên | 3,5 (trước 3,2) | 0 | 2,7 / 4,8 / 6,0 giây | **2,4 / 4,6 / 5,8 giây** |
| 25 phiên | 3,5 (trước 3,0) | 0 | 4,1 / 16,0 / 17,3 giây | 5,7 / 13,7 / 15,8 giây |

Đọc kết quả: ở 25 phiên, máy xử lý được nhiều hơn khoảng 15% số lần bấm mỗi giây, p95 giảm, nhưng p50 tăng. Kết quả không kết luận được vì dữ liệu thật đang đổi liên tục: đơn mới vào làm khóa bộ nhớ tạm đổi theo. Phía máy chủ, ở 25 phiên:
- báo cáo nhân sự p50 1,2–1,7 giây;
- kiểm độ mới (`freshness`, gửi kèm mỗi lần bấm, không dùng chung giữa người xem) p50 0,66–1,27 giây.

Phần lớn thời gian chờ giờ nằm ở hàng đợi khi CPU đã đầy. Đòn bẩy tiếp theo là bước kiểm độ mới, trong đó 0,25–0,3 giây là bước hỏi quyền ERP. Nhớ tạm kết quả bước này là thay đổi bảo mật, cần ADR trước.
