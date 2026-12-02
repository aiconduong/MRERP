# ADR-0112: Dòng chi phí quảng cáo nhập tay ở màn Quảng cáo

- Status: `Accepted`
- Date: `2026-11-28`
- Deciders: Người dùng, 28/11/2026:
  - "tạo mockup cho phép thêm một dòng, sửa xóa trong quảng cáo";
  - chọn "leaders và nhân sự trong team";
  - chọn "Chỉ dòng của mình" và "Có cộng";
  - "Làm thật".
- Related source of truth: [ADR-0096](0096-google-ads-cost-sync.md), [ADR-0108](0108-every-team-same-automation.md), [crm-requirements](../product/crm-requirements.md)
- Supersedes: `Không có`
- Superseded by: `Không có`

## Decision

- Bảng chi phí ở màn CRM **Quảng cáo** có nút **+ Thêm dòng**. Mỗi dòng nhập tay gồm:
  - ngày;
  - sản phẩm;
  - nhân sự;
  - số tiền;
  - tiền tệ: VND, hoặc ngoại tệ đã có tỷ giá tháng ở ô tỷ giá của Team;
  - tài khoản chạy: chữ, không bắt buộc;
  - ghi chú: AGENCY, TIKTOK, GOOGLE hoặc KHÁC.
- **Cộng vào CPQC** của nhân sự đó ở mọi nơi đọc CPQC Facebook/Team: màn Quảng cáo, Báo cáo chi phí, tổng Team và xếp hạng. Trên bảng, dòng mang nhãn "Nhập tay".
  - Ngoại tệ được quy ra VND theo tỷ giá tháng lúc lưu. Tỷ giá này được lưu cùng dòng, nên đổi tỷ giá sau đó không làm đổi số cũ.
- **Quyền:**
  - **Leader** của Team và **CEO**: thêm cho bất kỳ nhân sự nào trong Team, sửa và xóa mọi dòng nhập tay của Team.
  - **Nhân sự Ads** trong Team: chỉ thêm dòng cho chính mình, và chỉ sửa, xóa dòng do mình tạo.
  - Vai trò khác (Kế toán, Viewer…): chỉ xem.
  - Server kiểm mọi quyền.
- Dòng đồng bộ từ Facebook hoặc Google **không** sửa, xóa được.
- Xóa là xóa mềm (`deleted_at`). Mọi lần thêm, sửa, xóa đều có Audit, ghi giá trị trước và sau.

## Consequences

- Bảng mới `ManualAdCost`, migration `crm_domain.0058_manual_ad_cost`, nối sau `0057_pos_shop` (ADR-0111). Hai migration phải lên cùng lúc, hoặc lên theo thứ tự.
- `cpqc.converted()` cộng dòng nhập tay **sau** bước cache quy đổi, nên không cần xóa cache quy đổi. Khóa cache báo cáo (`report_cache`) và `ReportFreshnessView` có thêm dấu của các dòng nhập tay, nên báo cáo tự làm mới khi có dòng thay đổi.
- Khi lọc báo cáo theo một tài khoản quảng cáo, dòng nhập tay không hiện, vì dòng nhập tay không thuộc tài khoản Facebook nào.
- Khối GG (ADR-0096) đọc chi phí Google riêng nên chưa cộng dòng nhập tay. Nếu cần sẽ quyết định sau.

## Kiểm chứng

- `crm_domain/test_manual_ad_cost.py`:
  - Leader, CEO và Ads được phép theo đúng phạm vi;
  - Ads thêm cho người khác, hoặc sửa dòng người khác, thì bị từ chối;
  - người ngoài Team và Kế toán bị từ chối;
  - ngoại tệ chưa có tỷ giá thì bị từ chối;
  - CPQC tăng đúng số tiền, xóa thì giảm lại;
  - khóa cache báo cáo đổi khi có dòng thay đổi.
- `apps/mrerp/frontend/e2e/crm-ads-manual-row.spec.ts`: thêm, sửa, xóa ở 1440px và 375px.
