# ADR-0157: Bảng Test xếp theo mã win rồi chi phí mỗi mã; bục xếp hạng; tên MRE Trello

- Status: `Accepted`
- Date: `2026-12-16`
- Deciders: Người dùng, 16/12/2026: "làm thêm cả bảng test (lấy dữ liệu từ trello của công ty, phân hạng dựa trên mã win, nếu cùng mã win thì phân dựa trên chi phí thấp)"; chi phí "B+C" (ghi trên thẻ, so theo mỗi mã); "nâng cấp giao diện xếp hạng như ảnh 1"; "đổi hết toàn bộ tên kanban -> trello".
- Related source of truth: [ADR-0048](0048-kanban-test-ranking.md)
- Related open decision: `OD-37` (API chung cho cả hệ sinh thái)
- Supersedes: thứ tự hòa trong ADR-0048 (cùng số mã thì xếp theo mã nhân sự).
- Superseded by: `Không có`
- Status rationale: Người dùng yêu cầu trực tiếp; đường đọc giữ nguyên như ADR-0048 (chỉ đọc, ký Ed25519).

## Decision

1. Bảng Test ở "Đánh giá & Đổi thưởng → Bảng xếp hạng" xếp theo:
   1. số mã win nhiều hơn;
   2. cùng số mã thì **chi phí mỗi mã** thấp hơn. Chi phí mỗi mã = tổng chi phí ghi trên các thẻ win có chi phí / số thẻ đó;
   3. người không có chi phí nào xếp sau trong nhóm cùng số mã;
   4. cùng cả hai thì cùng hạng.
2. Bản chiếu từ MRE Trello gửi thêm `cost` cho từng thẻ (số ≥ 0, tùy chọn). Số sai thì ERP từ chối cả bản chiếu như các lỗi khác của ADR-0048.
3. Bảng Ads và bảng Test có **bục xếp hạng** 3 người đầu (2 · 1 · 3), sau đó là danh sách có thanh "Cách #1". Bảng Ads chọn được Doanh số / Doanh số − CPQC / %CPQC tốt nhất. Không đổi số.
4. Chữ người dùng thấy ở app Trello của công ty đổi từ "MREKANBAN/Kanban" thành **MRE Trello**. Đường dẫn `/mrekanban/`, tên header ký, dữ liệu sao lưu và tên bảng không đổi để không vỡ tích hợp.

## Open decision

- Người dùng muốn đường này thành **API chung của cả hệ sinh thái** (ERP và Trello đều của công ty). Chưa chọn hình thức (một cổng chung hay từng cặp ký khóa). Ghi vào open decisions, chưa làm.
- Cách ghi chi phí trên thẻ Trello (ô nào, định dạng nào) chưa biết. Cần người dùng cho xem một thẻ mẫu.

## Consequences

- ERP: `rewards_domain/kanban_ranking.ts` nhận `cost`, trả `test_cost` và `cost_per_win`.
- Bảng Test trên prod chỉ có số khi máy Trello có cấu hình khóa và nguồn (hiện máy đó trả 503). Cần quyền vào máy 103.75.184.105.
