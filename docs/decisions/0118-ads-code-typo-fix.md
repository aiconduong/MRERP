# ADR-0118: Sửa mã Ads gõ nhầm ngay trong Báo cáo chi phí

- Status: `Accepted`
- Date: `2026-11-28`
- Deciders: `Người dùng (CEO)`
- Related source of truth: `docs/architecture/crm-contract.md`, `apps/mrecrm/backend/crm_domain/ads_code_fix.py`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: `Người dùng duyệt 28/11/2026: "admin sửa THANHTT thành THANHNN thì tự động nhận diện và cộng doanh số vào người này (phòng ngừa luôn trường hợp trùng tên nhưng mã ads chắc chắn là chỉ có 1)"; "cả CEO và Leader"; "nên có icon cái bút để chỉnh sửa tên ở đây (… như sheet là leader sửa luôn tên, sau đó nhận diện luôn, không dài dòng)"; "Làm thật".`

## Context

Trend GG có một chiến dịch tên "THANHTT - VIT - TOILET BRUSH", nằm trong tài khoản THANHNN - C7. Đây là mã THANHNN gõ nhầm. Báo cáo hiện thêm một dòng "Nhân sự mới · THANHTT" riêng. Leader cần sửa mã ngay tại chỗ, giống sửa ô trên Sheet.

- **Đã chốt:** ERP là nguồn chuẩn của Employee (AGENTS §5). Mỗi mã Ads thuộc một người trong Team (ADR-0096). Mã không cấp lại (ADR-0102). Dữ liệu nguồn chỉ đọc (ADR-0115): CRM không sửa tên chiến dịch trên Google, Facebook hay Webcake.

## Decision

1. Bảng `AdsCodeFix` (Team, `wrong`, `right`). Ví dụ: THANHTT → THANHNN.
2. Mã sai được đổi thành mã đúng ở **một chỗ, trước mọi bước nhận diện**:
   - mã đọc từ tên chiến dịch (GG `google_cost`, FB `cpqc`);
   - mã khách chọn trên form đơn (Webcake/LadiPage, `webcake_order_attribution`);
   - danh sách "mã gợi ý" ở Kết nối Google.
   Sau đó bảng mã Ads, mã ERP và các dòng "Nhân sự mới" chỉ còn thấy mã đúng. Áp dụng cho cả ngày đã qua.
3. Khi mã đúng được gắn cho một người (bây giờ hoặc sau này), mã sai đi theo, không phải gắn lần hai. Bảng mã của Facebook cũng thấy mã sai thuộc người đó.
4. Chỉ so **mã**, không bao giờ so tên, nên hai người trùng tên không bị lẫn.
5. Quyền: CEO hoặc Leader của Team (`scope(write=True)`). Nhân sự Ads chỉ xem.
6. Giao diện: dòng "Nhân sự mới · MÃ" có icon bút ✎. Bấm, gõ mã đúng, Enter là xong. Lỗi báo ngay dưới ô; không có hộp xác nhận. Dòng mã đúng không thêm dòng chữ nào (người dùng 28/11: "đoạn này rất thừa thãi"); mã gõ nhầm chỉ hiện khi rê chuột vào mã. Hoàn tác vẫn có qua API `DELETE …/fixes/<uuid>/`, chưa có nút trên màn hình.
7. Các trường hợp bị từ chối:
   - mã sai định dạng `[A-Z0-9_]{2,20}`;
   - mã mới trùng mã cũ;
   - mã sai đang gắn cho một người (phải bỏ gắn trước);
   - sửa vòng.
   Chuỗi sửa được gộp thành một tầng: A→B rồi B→C thì A→C.
8. Mỗi lần sửa và hoàn tác đều ghi Audit (`ads_code_fixed`, `ads_code_fix_undone`). Khoá cache báo cáo (`report_cache`, `report_freshness`, `report_microcache`, khoá chuyển đổi CPQC) có thêm danh sách mã sửa.

## Consequences

- Tổng Team không đổi; chỉ chuyển dòng.
- Migration `0059_ads_code_fix` nối sau `0058_manual_ad_cost` (ADR-0112). Khi đưa lên prod phải đi cùng 0057 (POS) và 0058, hoặc chờ hai migration đó lên trước.
- Rollback: xóa các dòng `AdsCodeFix` để trở lại như cũ. Bảng mới không đụng bảng khác.

## Verification

- `crm_domain.test_ads_code_fix`:
  - gộp dòng và giữ tổng; đi qua API báo cáo thật;
  - gắn mã đúng thì mã sai đi theo (GG, bảng mã FB);
  - hoàn tác;
  - gộp chuỗi, chặn vòng;
  - từ chối sai định dạng và mã đã có người;
  - nhân sự Ads và Team khác bị chặn;
  - mã sai trên form đơn vào đúng người.
- `e2e/ads-code-fix.spec.ts`:
  - bút, Enter, chặn định dạng sai không gửi;
  - dòng mã đúng không có dòng chữ thừa (chỉ gợi ý khi rê chuột);
  - nhân sự Ads không có bút.
