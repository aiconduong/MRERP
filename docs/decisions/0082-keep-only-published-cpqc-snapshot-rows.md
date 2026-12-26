# ADR-0082: Chỉ giữ dòng chi phí CPQC của bản đang được báo cáo dùng

- Status: `Accepted`
- Date: `2026-11-17`
- Deciders: Người dùng chốt ngày 17/11/2026: chỉ giữ bản mới nhất (như ghi đè), xoá bản cũ ngay khi bản mới đã lên báo cáo; chấp nhận mất khả năng tra số giữa ngày.
- Related source of truth: [Facebook campaigns contract](../architecture/facebook-campaigns-contract.md), [CRM requirements](../product/crm-requirements.md), [Deployment](../05-huong-dan-va-van-hanh.md)
- Related open decision: `Không có`
- Supersedes: một phần [ADR-0036](0036-campaign-cpqc-report.md), [ADR-0037](0037-insights-only-backend-collection.md), [ADR-0067](0067-employee-day-cpqc-refresh.md): câu "giữ snapshot cũ để truy vết" đối với các dòng chi phí không còn được công bố.
- Superseded by: `Không có`
- Status rationale: Mỗi ngày có 7 lượt lấy số, mỗi lượt lưu một bản đầy đủ. Báo cáo chỉ dùng bản mới nhất, nên khoảng 77% bảng chi phí là dữ liệu không ai đọc và tăng khoảng 300 nghìn dòng mỗi tháng.

## Context

- **Đã chốt (giữ nguyên):**
  - Báo cáo, CPQC, trace và cache chỉ đọc bản mà `CampaignCoverage` hoặc `EmployeeCampaignCoverage` đang trỏ tới cho từng tài khoản và ngày.
  - Mỗi bản là tổng chi phí cả ngày tính đến lúc lấy, nên không cần cộng dồn giữa các bản.
  - Coverage không bao giờ lùi về bản cũ hơn.
- **Vấn đề:** VPS có 5.662 lượt lấy nhưng chỉ 1.280 lượt còn được trỏ tới. Bảng `crm_domain_campaignday` có 316 nghìn dòng (99 MB), và truy vấn chi phí phải đọc cả các dòng cũ.

## Decision

1. Dòng `CampaignDay` của một cặp (lượt lấy, ngày) mà không coverage và không overlay nào trỏ tới sẽ bị xoá.
2. **Thời điểm xoá:**
   - Ngay sau khi một lượt mới được công bố và commit (`transaction.on_commit` trong `publish_ready`), dọn các tài khoản và ngày của lượt đó.
   - Lệnh `python manage.py purge_superseded_snapshots` (có `--dry-run`) dọn toàn bộ, chạy lại được nhiều lần.
3. Bản ghi `CampaignReset` vẫn giữ: nó rất nhỏ, và lịch sử lượt lấy, số đếm, audit và trạng thái chạy đều trỏ tới nó. Chỉ các dòng chi phí không dùng bị xoá.
4. **Luôn giữ:**
   - Dòng của mọi cặp (lượt lấy, ngày) còn coverage hoặc overlay trỏ tới.
   - Lượt chưa `complete`.
   - Lượt mới xong chưa đủ 10 phút.
   - Lượt thuộc đợt lấy còn mở hoặc tạm dừng.
   - Bản gốc ghi trong audit `campaign.source_code_restore`.
5. Lỗi khi dọn không bao giờ làm hỏng việc công bố. Lượt dọn sau sẽ thử lại.

## Consequences

- **Mất:** không còn tra lại được số Facebook báo ở các khung giờ trước trong ngày. Nếu bản mới nhất sai, cách khắc phục là lấy lại từ Facebook (nguồn gốc vẫn giữ số), không còn bản trước để quay về.
- **Được:**
  - Bảng chi phí giảm khoảng 77% và không phình theo số lượt lấy.
  - Truy vấn chi phí và nhân sự lịch sử đọc ít dòng hơn.
  - Thêm chỉ mục `campaign_day_reset_date (reset_id, date)` cho cách đọc theo lượt và ngày.
- **Không đổi:**
  - Số trên mọi báo cáo; đã kiểm bằng so sánh 50/50 trên dữ liệu giả cả tháng, trước và sau khi dọn.
  - Ads vẫn thấy tài khoản đã có campaign của mình trong bản đang dùng.
- **Rollback:**
  - Sao lưu DB CRM (`pg_dump`) trước lần dọn đầu trên VPS. Muốn khôi phục bản cũ thì restore từ bản sao lưu.
  - Đặt lại image crm-backend cũ là tắt việc dọn sau công bố.
