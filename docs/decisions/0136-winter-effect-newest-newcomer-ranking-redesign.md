# ADR-0136: Hiệu ứng mùa đông, chỉ chào người mới nhất, làm lại Đánh giá & Đổi thưởng

- Status: `Accepted`
- Date: `2026-12-04`
- Deciders: Người dùng, 04/12/2026: "người mới chỉ chào đón tài khoản mới nhất (và chắc chắn không phải tài khoản admin)"; "ở bánh răng cài đặt ngoài toggle sáng tối thì thêm 1 toggle là hiệu ứng … hiệu ứng mùa đông … không ảnh hưởng view người nhìn, sẽ có tuyết rơi, ở background sẽ có trang trí snowman, ở border sẽ thêm trang trí decorate kiểu sinh nhật"; "chỉnh sửa lại toàn bộ giao diện của đánh giá và đổi thưởng, quan trọng nhất là tab bảng xếp hạng — sau đó cập nhật data bảng xếp hạng, top doanh số ở giao diện chính là lấy từ bảng xếp hạng này".
- Related source of truth: [Yêu cầu Tổng quan, Bảng tin và Công việc](../product/dashboard-feed-task-requirements.md), [ADR-0131](0131-feed-tz-layout-highlights.md), [ADR-0135](0135-feed-scoreboard-top-sales-and-menu.md), [ADR-0049](0049-ranking-publication-sync.md)
- Related open decision: `Không có`
- Supersedes: Phần "Người mới 30 ngày" của ADR-0131 (nay chỉ một người).
- Superseded by: `Không có`
- Status rationale: Người dùng yêu cầu trực tiếp ngày 04/12/2026.

## Decision

1. **Người mới ở Bảng tin.**
   - Chỉ hiện **một** người: người vào làm gần nhất trong 30 ngày, đang thử việc hoặc chính thức.
   - Không bao giờ là tài khoản quản trị (login `is_superuser` hoặc `is_staff`). Prod có "Administrator" (MRE0) vào 10/11 nên trước đây bị chào.
   - Ngày vào trùng nhau thì lấy hồ sơ tạo sau.
2. **Hiệu ứng mùa đông.**
   - Bánh răng Cài đặt có thêm công tắc "Hiệu ứng" dưới "Nền tối", ở cả ERP và CRM. Mặc định bật; tắt thì nhớ trong trình duyệt (`localStorage` `mrerp-effect`).
   - Gồm:
     - tuyết rơi nhẹ (tối đa 70 bông nhỏ, màu xanh băng nhạt trên nền sáng);
     - người tuyết là ảnh chụp thật làm nền đầu trang (người dùng 04/12/2026 gửi 3 ảnh người tuyết nền bokeh làm mức tối thiểu và chê vị trí góc menu "đơn điệu"): Bảng tin dùng người tuyết len xanh, Đánh giá & Đổi thưởng dùng người tuyết khăn hồng; ảnh đặt giữa tiêu đề và cụm nút, mép tan vào nền trời tuyết;
     - viền Giáng sinh quanh khung phải của Bảng tin (Sinh nhật, Người mới, Ghi nhận, Top doanh số): cành thông, nơ đỏ, chuông, quả châu, kiểu "website christmas border" người dùng gửi ngày 04/12/2026.
   - Không còn dây cờ ở mép trên màn hình: người dùng 04/12/2026 bỏ vì "đơn điệu".
   - Ảnh trang trí là ảnh thật giấy phép CC0 (rawpixel qua Openverse). Ảnh gốc có ô ca-rô in sẵn, đã tách nền và lưu WebP trong `public/decor/` (nguồn ở `public/decor/SOURCES.md`). App không gọi trang ngoài.
   - Không cản việc đọc và thao tác:
     - lớp hiệu ứng không nhận chuột hay bàn phím, không có chữ, ẩn khi in;
     - khi bật hiệu ứng, khung phải lùi xuống và có thêm dải trên/dưới để viền không đè chữ hay hàng nút lọc;
     - tuyết dừng khi tab bị ẩn và không vẽ khi máy chọn giảm chuyển động;
     - viền ẩn dưới 1100px; dưới 760px ảnh người tuyết mờ đi và lùi sang phải.
3. **Đánh giá & Đổi thưởng** dùng cùng giao diện Bảng tin (ADR-0135): nền xám nhạt, thẻ trắng bo góc, chữ đen than, nhấn vàng.
   - Tab dạng nút gạt; số sao khả dụng và đang giữ là hai thẻ số.
   - Bảng xếp hạng:
     - một thẻ có nút gạt Ads/Test và một ô Tháng dùng chung cho hai bảng;
     - bục top 3 (2 · 1 · 3), ô tìm nhân sự/Team, bảng đầy đủ có huy hiệu hạng, chữ viết tắt tên, vạch doanh số và dòng của chính mình tô vàng ("Bạn").
   - Cách tính, cột và quyền không đổi.
   - Thẻ quà (quà đang mở đổi, gợi ý và ô chi tiết) dùng ảnh sản phẩm thật thay biểu tượng:
     - ảnh chụp giấy phép CC0 (StockSnap qua Openverse), 640×400 WebP trong `public/gifts/` (nguồn ở `public/gifts/SOURCES.md`);
     - quà HR tạo có tên trùng gợi ý thì dùng ảnh gợi ý đó, không thì dùng ảnh theo loại quà;
     - nhận loại quà theo nguyên từ, nên "Sách kỹ năng" không còn bị coi là đồ ăn.
4. **Dữ liệu bảng xếp hạng.**
   - Khi đồng bộ xếp hạng (ADR-0049) đang tắt (`MRERP_RANKING_SYNC_ENABLED=false`, như prod), ERP không trả bản chụp đã lưu: `ranking-snapshot` trả `data: null`.
   - Lý do: prod giữ bản chụp tháng 11 từ 10/11 (chỉ số 1–9/11) và luôn hiện "Đang đồng bộ…".
   - Bảng xếp hạng vì thế đọc thẳng CRM khi mở và khi bấm "Làm mới". Đây cũng là nguồn khối Top doanh số của Bảng tin dùng (`top=3`), nên hai nơi cùng một bảng.
   - Bật lại đồng bộ thì bản chụp được dùng như cũ.

5. **Tuyết giống màn đăng nhập (người dùng 04/12/2026: "hiệu ứng tuyết rơi của màn hình đăng nhập đẹp hơn").**
   - Tuyết trong app vẽ theo cách màn đăng nhập vẽ: ba lớp xa/giữa/gần, hạt gần to, mềm, rơi nhanh, có gió nhẹ.
   - Trong app có chữ phía dưới, nên tuyết thưa hơn (tối đa 160 hạt) và hạt gần mờ nhất. Nền sáng dùng màu băng nhạt có viền xanh để hạt không biến mất trên nền trắng.
   - Người bật giảm chuyển động thấy một khung tuyết đứng yên, như màn đăng nhập.
6. **Biểu tượng LEADER ở Báo cáo chi phí CRM (người dùng 04/12/2026).**
   - Mọi dòng nhân sự là Leader trong bảng (cả kiểu Mới và Cũ, cả báo cáo Sheet) có nhãn vương miện "LEADER" cạnh tên.
   - Leader là người ERP xếp cấp bậc Leader. Kiểm prod 04/12: cấp bậc Leader khớp đúng người dẫn Team ở mọi Team (Ngô Thế Anh – EDU, Vương Đình Tâm – Trend Ads…). CRM chỉ đọc từ ngữ cảnh ERP, không lưu riêng; đổi Leader ở ERP thì nhãn đổi theo.
   - Biểu tượng: Lucide "crown" (lucide-static 1.87.0, giấy phép ISC, https://lucide.dev/icons/crown), ghi trong `LeaderBadge.tsx`.
   - Không đổi số, quyền hay thứ tự dòng.

## Consequences

- Mỗi lần mở tab Bảng xếp hạng là một lần CRM tính bảng tháng. Bảng không tự hỏi lại CRM mỗi 30 giây.
- Tháng 11 hiện số CRM hiện tại thay cho bản chụp 10/11.
