-- Sau khi chép CRM.
-- Lịch đọc chiến dịch: bỏ trỏ tới các lượt đọc cũ (không chép), chạy lại từ đầu.
UPDATE crm_domain_campaignschedule SET collection_id = NULL, deferred_collection_id = NULL,
  last_run_at = NULL, last_success_at = NULL, last_fetched_at = NULL, state = 'idle', error_code = '';
-- Chi phí nhập tay: chỉ giữ tháng 12/2026 (không tải lại được từ nguồn).
DELETE FROM crm_domain_manualadcost WHERE date < DATE '2026-12-01';
-- Quét Webcake theo workspace: giữ Team, workspace và công tắc; bỏ kết quả lượt quét cũ để đọc lại từ đầu.
UPDATE crm_domain_webcakeworkspacesweep SET page_counts = '{}'::jsonb, last_until = NULL, last_ok_at = NULL, last_error = '';
-- Cửa hàng POS: bỏ con trỏ đọc của prod để đọc lại đơn từ counts_from của khóa (tháng 12). Giữ khóa và Team.
UPDATE crm_domain_posshop SET cursor_until = NULL, last_started_at = NULL, last_ok_at = NULL, last_error = '', orders_seen = 0;
-- Sheet danh sách đen: đọc lại ngay.
UPDATE crm_domain_webcakesheetsource SET last_read_at = NULL, last_ok_at = NULL, last_error = '';
-- Khóa ghi (WriteLock) do migration 0002_write_lock và 0024_webcake_durable_inbox tạo; schema chỉ có cấu trúc nên phải thêm lại.
INSERT INTO crm_domain_writelock (id) VALUES (1), (2) ON CONFLICT (id) DO NOTHING;
