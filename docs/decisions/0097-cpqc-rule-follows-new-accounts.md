# ADR-0097: Tài khoản Facebook mới của nguồn Team tự vào quy tắc CPQC của tháng

- Status: `Accepted`
- Date: `2026-11-19`
- Deciders: Người dùng chốt ngày 19/11/2026:
  - đồng ý phạm vi: đổi token thì tài khoản mới phải được tính CPQC, không phải áp lại tay;
  - "tỉ giá sẽ luôn đi theo bảng đang có trên CRM, số trên CRM được leader điền là bao nhiêu thì dùng bấy nhiêu";
  - Google có bảng riêng cho CPQC và doanh số, không cộng lẫn với Facebook (đã chuyển lời cho phiên làm ADR-0096).
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [Yêu cầu CRM](../product/crm-requirements.md)
- Related open decision: `Không có`
- Supersedes: `Không có` (bổ sung [ADR-0088](0088-keep-previous-token-and-restore.md))
- Superseded by: `Không có`
- Status rationale: Ngày 19/11, Team EDU đổi sang token mới. CRM đã tự đọc bù chi phí của tài khoản mới, nhưng quy tắc CPQC tháng 11 vẫn là danh sách tài khoản của token cũ. Hậu quả: khoảng 640 USD chi phí VIT của EDU 115 không vào báo cáo cho tới khi quy tắc được áp lại tay.

## Decision

**Khi nào tự thêm:** mỗi lần nguồn riêng của Team cập nhật danh sách tài khoản, tức khi đổi token, kiểm tra quyền, hoặc một lượt đọc chi phí thấy tài khoản mới. Tài khoản Facebook đang đọc được mà quy tắc của tháng hiện tại chưa có thì được thêm vào.

**Cách thêm:**
- Dựa trên quy tắc đã áp mới nhất đang bao ngày hôm nay. CRM lưu một phiên bản quy tắc mới, cùng kỳ, cùng chế độ (ví dụ chỉ VIT), cùng danh sách tài khoản cũ, cộng các tài khoản mới.
- **Tỷ giá lấy đúng số đang có trong quy tắc trên CRM** cho cùng loại tiền, tức số Leader hoặc CEO đã điền. VND luôn là 1.
- **Không đoán tỷ giá.** Nếu quy tắc không có tỷ giá cho loại tiền đó, hoặc có nhiều tỷ giá khác nhau, CRM không thêm. Khung "CPQC · Nguồn" khi đó hiện "N tài khoản chưa vào quy tắc CPQC", rê chuột để xem tên.
- Các mục Google (mã khách hàng 10 chữ số, ADR-0096) giữ nguyên. Không bỏ tài khoản nào khỏi quy tắc, nên chi phí đã lấy của tài khoản mất quyền vẫn còn.
- Phiên bản mới ghi căn cứ "Tự thêm N tài khoản Facebook mới…", có Audit `cpqc.policy.auto_extend` và vẫn quay lại được như quy tắc áp tay.
- Không tự thêm cho:
  - nguồn token chung (`legacy`), vì ở đó CEO gán tài khoản cho Team;
  - Team chưa có quy tắc nào cho tháng hiện tại;
  - các tháng đã qua.

## Consequences

- Đổi token không còn làm thiếu CPQC của tài khoản mới, miễn là quy tắc tháng đã có tỷ giá cho loại tiền đó.
- Báo cáo dùng quy tắc áp sau cùng. Quy tắc tự thêm là phiên bản mới nhất cho tới khi CEO áp tay một bản khác.
- Rollback: đặt lại image CRM trước. Các phiên bản quy tắc đã tự tạo vẫn ở lịch sử, CEO có thể áp lại bản cũ trong Cài đặt CPQC.
