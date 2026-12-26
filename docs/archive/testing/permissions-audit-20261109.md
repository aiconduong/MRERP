# Kiểm thử phân quyền ERP/CRM — 09/11/2026

## Phạm vi

Chỉ kiểm thử và đọc cấu hình local; không sửa quyền/account/data thật, không triển khai hoặc đổi source. Thêm hai test People chống tự sửa Vị trí/cấp bậc/Team qua me và CEO allowed/Leader denied. PostgreSQL16 QA riêng, network none, chỉ mount code; test tạo database test_postgres riêng rồi hủy. Không gọi nguồn Meta/Webcake/Sheet/Apps Script.

## Kết quả hiện tại

### Lượt mở rộng theo yêu cầu kiểm thử kỹ hơn

Đã bổ sung **20 test method mới** (12 CRM, 8 ERP), trong đó có các ma trận subTest theo role, phương thức HTTP và kiểu giả mạo. Kết quả cuối trên PostgreSQL QA:

| Bộ kiểm thử | Kết quả | Thời gian chạy test |
| --- | --- | --- |
| Toàn bộ crm_domain, bao gồm hồi quy nghiệp vụ | 590/590 đạt | 40,357 giây |
| Nhóm phân quyền ERP nêu dưới đây | 126/126 đạt, không skip | 29,322 giây |

Tổng 716 test đạt; không gọi đây là 716 ca phân quyền riêng biệt vì suite CRM bao gồm cả nghiệp vụ. Không thay code sản phẩm, quyền thật, cấu hình triển khai hoặc dữ liệu EDU. Chỉ thêm/sửa test và báo cáo.

Các test mới kiểm tra:

- CEO/Kế toán đọc Team rộng nhưng chỉ sửa tỷ giá trong write scope; mất write scope phải chặn. Có ca Kế toán sửa hợp lệ để tránh kết quả xanh do chặn mọi request.
- Giả header role/employee, giả Team/nhân sự trong query không mở rộng quyền; không cookie không được gọi ERP bridge.
- Viewer bị chặn POST/PUT/PATCH/DELETE trước xử lý nội dung. Các request đi qua MRERPSessionBridge/fetch_context thật; chỉ mock HTTP transport tới ERP, không force-authenticate hoặc mock bỏ qua bước thu hẹp write scope.
- Thu hồi scope sau lần đọc thành công áp dụng ngay cho danh sách, UUID chi tiết, tổng số đơn/doanh số và file Excel. Ads legacy không thấy tên/số điện thoại khách trong chi tiết hoặc Excel.
- ERP trả 401/403, mất kết nối hoặc context sai cấu trúc/role không trả lại dữ liệu của lần được phép trước đó.
- Xóa CRM grant làm mất quyền ghi ở context tiếp theo; Team vô hiệu mất read/write scope; quyền đọc toàn công ty không vượt trạng thái khóa/nghỉ việc.
- Chữ ký bridge không dùng lại được khi sửa CSRF, Origin, Referer hoặc query; issuer sai, thời gian tương lai, lifetime bằng 0, nonce trống/quá dài đều bị từ chối.
- Cookie đã logout không đăng nhập lại được; phiên hợp lệ vẫn phải qua CSRF khi sửa hồ sơ; native Staff không dùng header để giả CEO.

Hai assertion cũ bên dưới đã được cập nhật đúng hợp đồng ADR0069/0070: whitelist trường context bổ sung chính xác job_title/rank; production thiếu chữ ký phải trả chính xác 403. Không đổi code để bỏ kiểm tra quyền. Các test chữ ký hợp lệ/replay và scope tiếp tục chạy trong suite.

Log cuối: `tmp/permission-qa-20261109/crm-expanded.log` và `tmp/permission-qa-20261109/erp-expanded.log`. Không có test mới thất bại trong lượt cuối; chưa phát hiện vượt quyền trong phạm vi này. Đây là kiểm thử backend QA, chưa phải kiểm chứng mọi thao tác UI hay triển khai HTTPS VPS thật.

### Lượt ban đầu (giữ để đối chiếu)

- CRM: toàn bộ crm_domain **578/578 đạt**, 46,683 giây, PostgreSQL. Bao gồm scope list/detail/export/report, write permission, identity failure, field redaction, Team-read candidate, secret, source, nhập file, CPQC, blacklist/review, sales FX, webhook đồng thời/chống trùng.
- ERP: **116/118 đạt**, 31,361 giây, PostgreSQL, không skip. People, CRM bridge/automation, job title, native Identity/service signature, Documents, catalog/redemption, Performance và Leave approver routing. Đây là nhóm chọn theo phạm vi; không phải toàn bộ suite ERP.
- Lượt ERP SQLite trước:116 test,110 đạt,2 fail,4 skip khóa hàng. Lượt PostgreSQL chạy thêm2test mới và đủ4trường hợp từng skip.

## Hai kiểm thử chưa đạt ở lượt ban đầu

1. rewards_domain.test_compact_rewards.test_rewards_context_without_crm_grant_and_redaction: kỳ vọng employee chỉ có uuid/code/name/team_uuid. Context hiện thêm job_title/rank theo ADR0070 để lọc Ads. Assertion cũ; không có PII mới trong diff.
2. rewards_domain.test_compact_rewards.test_new_context_is_local_only: kỳ vọng404 khi production. ServiceSignatureMiddleware mới theo ADR0069 trả403 service_auth_failed trước view khi request thiếu chữ ký. Yêu cầu bị chặn, không phải cho phép trái quyền. Test cần chuyển sang hợp đồng production mới, giữ kiểm tra unsigned denied và signed allowed đúng purpose.

Ở lượt ban đầu chưa sửa hai kỳ vọng này nên không tính là đạt. Lượt mở rộng ở trên đã sửa theo hợp đồng và chạy lại. Không suy ra đã rà hết mọi endpoint/UI.

## Local thực chạy so với candidate VPS

Đọc settings trong container backend: environment development, identity mock, CRM_TEAM_READ_ACCESS=False, company-read Team UUID count0. CRMAccessGrant có1ceo,7leader, không có ads/accountant; số bản ghi grant không tự chứng minh account còn active. Không thay cấu hình này.

Local legacy: CRM cần grant riêng; CEO/Kế toán theo scope; Leader trong Team quản lý; Ads nếu được cấp chỉ đơn mình và che liên hệ khách. HR/Staff không tự có CRM từ job title.

Candidate ADR0069, đã test bằng override QA: mọi account/employment hợp lệ đọc Team hiện tại gồm liên hệ khách; Leader thêm Team quản lý; CEO/Backoffice UUID đọc công ty. Read scope không cấp write role. Không Team không dữ liệu; đổi Team áp dụng context mới. Chưa bật chế độ này trong local thật.

## Các quyền đã kiểm

- Staff xem Vị trí của mình, không ghi đè job_title/rank/team từ me; Leader không sửa Vị trí; HR/CEO được sửa theo Team options.
- Leader ngoài Team bị chặn; viewer/Ads không biến quyền đọc thành nhập/sửa/COD/blacklist.
- Sales FX chỉ CEO/Kế toán trong scope; catalog quà chỉHR; lịch sử sao chỉ chính mình.
- Khóa/nghỉ việc/thiếu capability/hết phiên bị từ chối; bridge mất kết nối không dùng quyền cũ; CSRF/chữ ký hết hạn/sai purpose/replay bị chặn.
- API bảng xếp hạng không cấp quyền đọc CRM khác. Dữ liệu HR nhạy cảm không nằm trong CRM context.

Raw log ở tmp/permission-qa-20261109 (local, không chứa dữ liệu khách thật). Không dùng kết quả API này làm chứng nhận UI theo từng vai trò hoặc nghiệm thu HTTPS VPS thực.
