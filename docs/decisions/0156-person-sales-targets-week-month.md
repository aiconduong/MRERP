# ADR-0156: Mục tiêu tuần và tháng của từng nhân sự ở Báo cáo chi phí

- Status: `Accepted`
- Date: `2026-12-16`
- Deciders: Người dùng, 16/12/2026: "ở báo cáo chi phí cho 2 nút mục tiêu tuần, tháng để nhân sự nắm được đã hoàn thành bao nhiêu/thời gian đó"; mục tiêu tuần "cả A+B" (mặc định chia từ tháng, Leader đặt được).
- Related source of truth: [Báo cáo chi phí CRM](../product/crm-requirements.md)
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: Người dùng yêu cầu trực tiếp. Chỉ thêm bảng mới ở CRM, không đổi cách tính doanh số.

## Decision

1. Báo cáo chi phí (CRM) có thêm hai nút cạnh "Cũ / Mới": **Mục tiêu tuần** và **Mục tiêu tháng**. Hai nút chỉ đổi cách xem, không đổi số.
2. Mỗi dòng là một nhân sự có hồ sơ ERP. Dòng "Chưa nhận diện" và tên chỉ có ở Sheet không có mục tiêu. Mỗi dòng có:
   - doanh số đã đạt trong kỳ, % mục tiêu, dự kiến cuối kỳ;
   - vạch "nên đạt hôm nay";
   - nhãn Kịp / Sát / Chậm.
3. Mục tiêu tháng:
   - Leader/CEO đặt được cho từng người.
   - Chưa đặt thì hiện **mục tiêu gợi ý**, ghi rõ là gợi ý: mục tiêu tháng của Team (đã có) nhân phần doanh số của người đó; Team chưa có mục tiêu thì lấy nhịp hiện tại × 1,1.
4. Mục tiêu tuần:
   - Mặc định là mục tiêu tháng × số ngày của tuần trong tháng / số ngày của tháng.
   - Leader/CEO đặt riêng được từng tuần. Tuần bắt đầu thứ Hai; tuần đầu bắt đầu ngày 1 của tháng.
5. Quyền:
   - Leader/CEO/Admin thấy cả Team và sửa được.
   - Nhân sự khác chỉ thấy dòng của chính mình, không sửa.
   - Máy chủ chặn sửa người ngoài Team.
6. Lưu ở CRM, bảng `crm_domain_personsalestarget` (Team, nhân sự, kỳ tuần/tháng, ngày bắt đầu, số mục tiêu, version). Hai người sửa cùng lúc thì người sau nhận lỗi 409. Mỗi lần sửa ghi Audit `person_target.update`.
7. Doanh số dùng đúng số của báo cáo (đã theo ADR-0075).

## Consequences

- API `GET/PUT /api/v1/crm/reports/person-targets/`.
- Phải chạy `schema/crm-person-targets.sql` trên `mrecrm_node` trước khi đổi image CRM.
- Quay lui: đổi lại image; bảng mới để nguyên không ảnh hưởng.
