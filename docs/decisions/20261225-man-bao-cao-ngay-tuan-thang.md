# ADR 20261225: Màn viết báo cáo Ngày / Tuần / Tháng theo kiểu màn Ads

- Status: `Accepted`
- Date: `2026-12-25`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/mrerp/frontend/src/reports/ReportDesk.tsx`, `apps/mrerp/frontend/src/reports/formParts.tsx`
- Related open decision: `Không có`
- Supersedes: `Bố cục màn viết báo cáo ngày / tuần / tháng của ADR-0172`
- Superseded by: `Không có`
- Status rationale: `Sau khi ADR-0215 lên web thật, người dùng gửi ảnh màn báo cáo tuần của mình ngày 25/12/2026: "của tôi vẫn trông như thế này"; duyệt mockup cùng ngày: "Duyệt, lên dev".`

## Context

ADR-0215 chỉ làm lại màn viết Báo cáo Ads / Test. Người ở vị trí khác, và mục "Báo cáo khác" của người viết Ads / Test, vẫn dùng màn cũ.

## Decision

1. Một câu ở đầu nói tình trạng của kỳ: chưa gửi, đã gửi, hoặc có thay đổi chưa gửi lại. Không có dòng phụ, không có câu gợi ý trong ô viết (như ADR-0215).
2. Dải kỳ thay mũi tên và cột "Các kỳ trước": 7 ngày, 6 tuần hoặc 6 tháng, có chấm tình trạng. Báo cáo không bắt buộc thì không ghi là thiếu.
3. Form đánh số: Việc đã làm (Viết tự do hoặc Danh sách việc, kèm tệp), Kế hoạch (chỉ khi chọn Danh sách việc), Vấn đề cần hỗ trợ, Gửi cho ai. Người nhận hiện ngay trên form; nút gửi ghi số người nhận.
4. Gửi rồi thì hiện báo cáo đã gửi và người nhận; muốn đổi thì bấm Sửa rồi gửi lại.
5. Quyền đọc, thông báo, hạn gửi và API không đổi: Leader, người được thêm và người tạo Check-in của kỳ đọc được.
6. Màn danh sách của Leader và CEO (ADR-0175) không đổi.

## Verification

- `e2e/report-desk.spec.ts` (máy tính và điện thoại), `e2e/keep-after-reload.spec.ts`.
