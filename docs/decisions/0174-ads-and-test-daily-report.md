# ADR-0174: Báo cáo Ads / Báo cáo Test là báo cáo chính; ngày / tuần / tháng thành "Báo cáo khác"

- Status: `Accepted`
- Date: `2026-12-19`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/report_domain/role.ts`, `apps/node-backend/schema/erp-role-report.sql`
- Related open decision: `Không có`
- Supersedes: `Phần "báo cáo ngày / tuần / tháng là việc phải gửi" của ADR-0172`
- Superseded by: `ADR-0175 (chỉ cách Leader xem); ADR-0215 (mục 5: người cùng Team không còn đọc; bố cục màn viết)`
- Status rationale: `Người dùng 19/12/2026: "thu gọn lại 3 cái báo cáo ngày tuần tháng thì thành 1 tab báo cáo khác, còn tab chính là báo cáo cho ads, test (tùy role trong hệ thống) (sẽ phải copy paste ảnh từ nơi khác được) và trường nhập là tự do"; "nếu ai xin nghỉ thì ko cần nộp báo cáo ngày đó"; "làm theo cái form này thoi, ảnh + text"; duyệt mockup "Duyệt, làm thật".`

## Context

- Người chạy Ads và Tester đang báo cáo camp mỗi ngày trong nhóm chat của Team: dán ảnh chụp màn hình rồi viết vài dòng. Báo cáo theo danh sách việc (ADR-0172) không hợp với họ.

## Decision

1. Màn Báo cáo có các tab **Báo cáo Ads**, **Báo cáo Test**, **Báo cáo khác**. Tab Ads / Test hiện theo vị trí trên hồ sơ ERP (vị trí chính hoặc vị trí thứ hai, ADR-0168): bắt đầu bằng "Ads" là Ads, bắt đầu bằng "Test" là Test. Người có cả hai thì viết cả hai. Vị trí khác chỉ có Báo cáo khác.
2. Báo cáo Ads / Test là **ảnh + chữ**: tối đa 6 ảnh (dán Ctrl+V, kéo thả hoặc chọn tệp; JPG, PNG, WebP) và một ô chữ tự do tới 4.000 ký tự. Phải có ít nhất ảnh hoặc chữ.
3. Mỗi ngày làm việc một báo cáo cho mỗi loại, hạn là giờ hết ca. Quá hạn chưa gửi là "Chưa gửi", gửi sau hạn là "Gửi muộn". Ngày nghỉ cả ngày có đơn đã duyệt và ngày nghỉ chung thì không phải gửi; nghỉ nửa ngày vẫn gửi.
4. Leader và CEO không viết báo cáo Ads / Test, chỉ đọc của người mình dẫn dắt và nhắc người chưa gửi (mỗi người một lần mỗi giờ, có thông báo).
5. Báo cáo đã gửi được đọc bởi người cùng Team chính viết cùng loại báo cáo, và Leader của người gửi. Bản đang viết và ảnh chưa gửi chỉ người viết thấy. Ảnh tải về theo đúng quyền này.
6. Sửa và gửi lại được trong ngày; sang ngày thì báo cáo đã gửi giữ nguyên. Ngày cũ chưa gửi vẫn gửi bù được.
7. Báo cáo ngày / tuần / tháng **không còn bắt buộc** (`report_domain_setting.owed = false`): không tính thiếu, không đếm ở menu, vẫn viết và gửi được. Con số ở menu chỉ đếm báo cáo Ads / Test chưa gửi hôm nay.
8. Ở "Gửi cho", Leader luôn nhận; người viết **chọn thêm** tối đa 10 người đang làm việc bất kỳ (trừ chính mình). Người được chọn đọc được báo cáo loại đó của riêng người viết ấy (đã gửi), nhận thông báo một lần mỗi báo cáo, không nhắc được. Danh sách giữ cho các ngày sau tới khi người viết bỏ; bỏ thì hết quyền đọc ngay (người dùng 19/12/2026: "chỗ gửi cho này phải để nhân sự được chọn"; chọn "Leader + thêm người", "Bất kỳ ai đang làm việc").

## Consequences

- Ảnh lưu thành tệp trong kho tệp của ERP, không nằm trong nội dung báo cáo. Ảnh bị bỏ khi gửi lại thì xóa khỏi kho.
- Bật lại bắt buộc ngày / tuần / tháng chỉ cần đổi `owed` về `true`; không cần đổi mã.
- Check-in của Lịch (ADR-0170) giữ nguyên.
- Người viết Ads / Test chưa có Leader hoặc CEO nhận thì chưa viết được.

## Verification

- `npx vitest run packages/erp/src/report_domain` (45 test, gồm `role.test.ts`: ai viết, ai đọc, người ngoài Team, loại khác, chưa đăng nhập, tệp không phải ảnh, nghỉ phép, gửi lại, nhắc).
- Bấm thử giao diện thật với dữ liệu giả, máy tính 1440 px và điện thoại 390 px.
