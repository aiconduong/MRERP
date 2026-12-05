# ADR-0135: Bảng tin kiểu "Bảng điểm" đầy chiều ngang, khối Top doanh số, menu trái mới

- Status: `Accepted`
- Date: `2026-12-04`
- Deciders: Người dùng, 04/12/2026: chọn hướng "Bảng điểm" kiểu 1 Trắng xám, muốn "layout fill chiều ngang của màn hình hơn", "design lại cả thanh menu bên trái", thêm "top doanh số gọn (chỉ vài cái tên)" lấy từ "bảng xếp hạng" của Đánh giá và Đổi thưởng (bảng Ads công ty, xếp hạng chung toàn công ty), hiện 3 tên + Team; rồi "Làm thật". Cũng ngày đó: xóa hộp "người chờ xác nhận chính thức" ở màn Nhân sự.
- Related source of truth: [Yêu cầu Tổng quan, Bảng tin và Công việc](../product/dashboard-feed-task-requirements.md), [Dashboard–Feed–Task contract](../architecture/dashboard-feed-task-contract.md), [CRM contract](../architecture/crm-contract.md), [ADR-0131](0131-feed-tz-layout-highlights.md), [ADR-0123](0123-report-new-view-and-clean-theme.md)
- Related open decision: `Không có`
- Supersedes: Một phần câu "Dashboard không gọi CRM hoặc ASSETCONTROL đồng bộ" ở yêu cầu Bảng tin, chỉ cho khối Top doanh số (xem điểm 2). Bảng màu "Sáng" của ADR-0123 không còn áp cho menu trái ERP và trang Bảng tin.
- Superseded by: `Không có`
- Status rationale: Người dùng chọn mockup và yêu cầu trực tiếp ngày 04/12/2026.

## Decision

1. **Giao diện Bảng tin.** Theo mockup `output/mockups/bang-tin-day-ngang.html`:
   - Nền xám rất nhạt, thẻ trắng, chữ đen than, màu nhấn vàng `#ffc400` (vàng đậm `#c99700` cho chữ/số trên nền trắng). Font Manrope; số hạng dùng Barlow Condensed.
   - Cột phải là một thẻ trắng như thẻ bài (người dùng 04/12/2026 bỏ nền đen: "màu đen cũng rất xấu", chọn "1 · Trắng" trong `output/mockups/bang-tin-mau-khung.html`), gồm Sinh nhật, Người mới, Ghi nhận nhiều nhất, Top doanh số; số hạng 1 và sao màu vàng đậm, ô sinh nhật hôm nay màu vàng.
   - Trang dùng hết chiều ngang, không còn khung giữa 1120px. Cột phải luôn một cột dọc (rộng 316–400px); không chia hai cột nằm ngang ở màn rộng (người dùng: "khung màu đen sang ngang nhiều quá xấu"). Dưới 1100px cột phải thành dải thẻ trượt ngang trên đầu.
   - Bố cục, quyền và hành vi của ADR-0131/0132 giữ nguyên.
2. **Top doanh số.**
   - Nguồn: đúng bảng xếp hạng Ads toàn công ty của Đánh giá & Đổi thưởng, xếp theo doanh số, nguồn "API trực tiếp" (`facebook_sheet`), tháng hiện tại.
   - Ai thấy: người có `rewards_domain.view_rewards`, như bảng xếp hạng ở Đổi thưởng. Không mở thêm quyền.
   - Hiện gì: hạng 1–3, tên, Team. Team là Team người đó có doanh số lớn nhất trong tháng. Không hiện số tiền.
   - Người có doanh số bằng 0 hoặc chưa có doanh số không vào top.
   - Cách đọc:
     - ưu tiên số ERP đã đồng bộ (`/api/v1/rewards/ranking-snapshot/`, khi có dữ liệu tháng và không `stale`);
     - nếu không có thì hỏi CRM `GET /api/v1/crm/rewards-leaderboard/?top=3`. CRM giữ kết quả chung toàn công ty 10 phút và chỉ trả `employee_uuid, employee_code, display_name, team_name, rank`. Bảng đầy đủ ở Đổi thưởng và nút "Làm mới" vẫn đọc số mới, không qua bộ nhớ này;
     - mỗi trình duyệt hỏi CRM tối đa 1 lần/giờ (giữ bản sao 3 tên trong `localStorage`).
   - Không chặn Bảng tin: chỉ hỏi sau khi bài đã hiện. CRM lỗi thì ẩn khối, không báo lỗi.
   - Đây là request riêng của trình duyệt sau khi trang đã tải, không phải gọi CRM trong request tải Bảng tin. Khi bật lại đồng bộ xếp hạng (ADR-0049) thì Bảng tin tự dùng số ERP, không hỏi CRM.
3. **Menu trái ERP** (mọi màn ERP, theme sáng):
   - nền trắng, nhóm chữ in hoa nhỏ;
   - mục cao 38px bo 10px; mục đang mở là ô đen than chữ trắng, icon vàng;
   - logo tròn không còn viền phát sáng;
   - thẻ tài khoản (tên, mã) chuyển từ thanh trên xuống chân menu, menu của nó mở lên trên. Nhãn nút "Tài khoản của …" giữ nguyên;
   - menu thu gọn chỉ còn avatar;
   - thanh trên còn thông báo và cài đặt; ở Bảng tin thanh trên không lặp tiêu đề trên máy tính.
   - Không thêm huy hiệu số việc ở menu vì chưa có nguồn số đếm.
4. **Màn Nhân sự.** Bỏ hộp "N người chờ xác nhận chính thức". Người chờ duyệt vẫn có chữ "Duyệt" ở dòng danh bạ và nút xác nhận trong hồ sơ.

## Alternatives considered

- Chỉ dùng số ERP đã đồng bộ: đúng tài liệu cũ, nhưng trên VPS đồng bộ xếp hạng đang tắt (số dừng ở 10/11), khối sẽ luôn ẩn.
- Mỗi trình duyệt tự gọi bảng đầy đủ của CRM: khoảng 77 tài khoản có `view_rewards`, CRM phải tính lại cả bảng cho từng người. Không chọn; dùng `top=3` có bộ nhớ chung 10 phút.
- Hiện cả số tiền: không chọn, người dùng chọn "3 tên + Team".

## Consequences

- Test CRM `crm_domain/test_rewards_leaderboard.py::FeedTopSellersTests`:
  - top theo doanh số, chỉ tên và Team, không có tiền;
  - bỏ người doanh số 0 hoặc chưa có;
  - kết quả chung 10 phút, bảng đầy đủ vẫn tính mới;
  - `top` sai trả 400.
- Test E2E `feed-scoreboard.spec.ts` (1920/1366/375):
  - Top doanh số hiện tên và Team;
  - trang đầy chiều ngang, không tràn;
  - thẻ tài khoản ở chân menu mở được menu;
  - tải lại trong giờ không hỏi CRM lần nữa;
  - CRM lỗi thì khối ẩn, Bảng tin vẫn chạy.
- `rewards-compact.spec.ts` chỉ loại cuộc gọi `top=3` khỏi phép kiểm "chưa tải bảng đầy đủ".
- Đưa lên VPS cần CRM backend (không migration) và ERP frontend; ERP backend không đổi.
