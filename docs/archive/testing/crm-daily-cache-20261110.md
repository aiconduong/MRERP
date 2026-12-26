# Tái sử dụng báo cáo theo ngày — 10/11/2026

## Trạng thái

Đã hiện thực và kiểm thử tối ưu trên bản sao, chạy lại **đủ 30 phút với 100 phiên** sau khi người dùng giải phóng RAM. **Chưa đạt mục tiêu 80 Reload dưới 5 giây:** p95 chung 5,946 giây. Lượt đầu bị bộ bảo vệ dừng vì RAM Windows còn 480 MiB được giữ riêng, không cộng thời gian. Không triển khai code vào app thật; không sửa giao diện, công thức CPQC, tỷ giá hoặc dữ liệu đơn.

## Thay đổi

- Cache quy đổi và nhóm chi phí theo ngày, dựa trên coverage chung, overlay nhân sự, tài khoản và policy của chính ngày đó. Snapshot đổi ngày nào chỉ tính lại ngày đó; chữ ký công bố toàn kỳ vẫn giữ nguyên.
- Cache tiền dùng UUID nhân sự; thay tên/chức danh không làm tính lại tiền. Cache nhóm hiển thị vẫn gồm tên/mã nhân sự và tên tài khoản. Phạm vi UUID, bộ lọc, quyền và kiểm tra ERP mỗi request vẫn áp dụng.
- Cache fragment nén tối đa 16 MiB trước nén, 512 KiB lưu, TTL 600 giây; lỗi cache tính lại từ nguồn. Không ghi thêm dữ liệu nghiệp vụ hoặc migration.
- Fingerprint response giới hạn theo Team/kỳ được chọn. Endpoint campaign cũ chỉ đọc coverage chung nên không bị vô hiệu hóa bởi overlay mà endpoint đó không sử dụng.

## Kiểm chứng

256 kiểm thử backend đạt (20,267 giây), OpenAPI validate đạt. Có kiểm tra cache bật/tắt trả cùng kết quả và dấu vết, thay snapshot/policy chỉ truy vấn lại ngày đổi, lỗi cache, thay nhãn nhân sự và thu hẹp UUID. Bao gồm regression CPQC, báo cáo, coverage, quyền, lịch, Webcake và tỷ giá.

Đo riêng trên QA với publication trong transaction rồi rollback: cache lạnh 0,207 giây; cache nóng 0,101 giây; một ngày đổi 0,308 giây; không cache 1,038 giây. Kết quả giống nhau, rollback phục hồi đúng số cũ. Đây là phép đo đơn lẻ, không thay tải đồng thời.

## Lượt tải bị gián đoạn

100 phiên native, bản sao PostgreSQL và nguồn Meta/Webcake giả lập; cùng giới hạn CPU và harness của [lượt trước](crm-report-optimization-20261109.md). Warm-up 25 phiên không tính vào thời lượng 100 phiên.

Pha 50 Ads dừng sau 709,51 giây: 27.540 request, p95 chung 4,616 giây; 122 lỗi gồm 51 lỗi vận chuyển, 69 HTTP 503 và 2 HTTP 500. Bản ghi progress trước dừng ở 630,4 giây còn 0 lỗi. Log ghi nhận SIGTERM khi watchdog dừng QA; harness không lưu thời điểm riêng từng request nên không kết luận chính xác toàn bộ lỗi đều do shutdown.

| Nhóm request | p95 |
|---|---:|
| Mở Thống kê đầu pha | 7,478 giây |
| Cập nhật Thống kê | 4,248 giây |
| Chi phí | 4,656 giây |
| Campaign | 4,722 giây |

Không dùng p95 chung để tuyên bố mọi endpoint đạt. Chưa chạy pha 80 Reload trong lượt này. CRM, DB và driver không có cờ OOM; dừng do RAM trống toàn máy. Probe phiên app thật vẫn thành công ở lần kích hoạt dừng (38 ms); probe này không đại diện mọi màn hình thật.

## Bảo toàn và đối chiếu

- Hash toàn bộ trường của 753.218 CampaignDay, 16 SheetDay và 2.860 Order có trước lượt tải giữ nguyên.
- Đối chiếu domain sau dừng: Thống kê bằng bảng chi phí ở cả 8 Team, 0 sai lệch doanh số/số đơn so ledger, 0 chênh lệch đối soát nguồn. Đây không phải nghiệm thu HTTP cuối lượt 30 phút.
- 434/435 ID đơn giả lập đã vào inbox; ID cuối gửi khi môi trường dừng chưa có trong inbox. Không tuyên bố lượt bị gián đoạn này không mất đơn. Đơn thử không thuộc doanh số thật.
- Bằng chứng riêng tư trong `tmp/scale80`, không đưa cookie, secret hoặc dữ liệu nguồn vào Git.

## Lượt chạy lại hoàn thành

| Pha | Thời lượng | Request | Lỗi | p95 chung |
|---|---:|---:|---:|---:|
| 50 Ads | 902,38 giây | 33.363 | 0 | 5,463 giây |
| 80 Reload | 902,62 giây | 34.251 | 0 | 5,946 giây |

Tổng 1.805 giây, 67.614 request. Không tính warm-up 25 phiên. Code giữ nguyên suốt lượt đo, cả 10 hash file ứng dụng khớp sau đối chiếu.

| Nhóm request | p95 pha 50 | p95 pha 80 |
|---|---:|---:|
| Mở Thống kê đầu pha | 10,077 giây | 7,742 giây |
| Cập nhật Thống kê | 4,824 giây | 5,746 giây |
| Chi phí | 5,332 giây | 6,214 giây |
| Campaign | 5,852 giây | 6,017 giây |

80/80 Reload công bố và đối chiếu xong trong 446,42 giây; 400 lần lấy trên 80 tài khoản, không chồng nguồn. Thời gian này dài hơn lượt trước (366,20 giây), dù p95 HTTP pha 80 giảm từ 11,316 xuống 5,946 giây. Hai lượt local khác ngày và số dòng lịch sử đã tăng; không coi đây là benchmark phần cứng được kiểm soát hoàn toàn.

Đối chiếu HTTP cuối lượt: mỗi nhân sự 6.300.000 VND, tổng 504.000.000 VND; 8/8 bảng chi phí bằng Thống kê (63.000.000 VND/Team). Doanh số/số đơn từng người khớp ledger; 934 đơn mới vào đủ, 93 gửi lại không nhân đôi, 0 lỗi vận chuyển. Tiền và đơn đều giả lập.

Hash 773.218 CampaignDay, 16 SheetDay, 3.295 Order có trước lượt chạy lại không đổi; 160.000 dòng seed không đổi spend. Không OOM ở CRM, ERP, DB, worker, Redis hoặc driver. 368 probe app thật đều thành công, p95 78 ms, tối đa 142 ms; RAM Windows thấp nhất 1.625 MiB. Không suy rộng probe phiên thành kiểm chứng mọi màn hình thật.

Đo sau tải: report domain 0,259 giây, 19 truy vấn/0,147 giây SQL; bảng chi phí nóng 0,177 giây. Kết quả này cho thấy phép đo đơn lẻ nhanh hơn đáng kể dưới tải, nhưng chưa đủ để quy toàn bộ phần chậm cho một truy vấn. Cần tiếp tục đo hàng đợi HTTP, kiểm quyền và truy vấn dưới tải; không thay công thức hoặc giảm kiểm quyền để đạt benchmark.

## Còn phải làm

Mục tiêu p95 báo cáo dưới 5 giây vẫn chưa đạt, kể cả Chi phí và Campaign. Giữ kết quả này làm baseline tiếp theo; không tuyên bố đã nghiệm thu 100 người trên VPS. Không giảm ngưỡng bảo vệ hoặc dừng app thật để đạt benchmark.
