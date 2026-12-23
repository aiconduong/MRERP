# ADR-0162: Một form Nghỉ / Đến muộn / Về sớm

- Status: `Accepted`
- Date: `2026-12-17`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/leave_domain/models.ts` (REQUEST_KINDS), `apps/node-backend/schema/erp-leave-late.sql`, `apps/node-backend/schema/erp-leave-early.sql`
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `ADR-0182 (phần Team không có Leader)`
- Status rationale: `Người dùng 17/12/2026: "làm thêm màn hình xin đi muộn ngay tại khung xin nghỉ … xin đi muộn sẽ không ảnh hưởng đến bảng công, kể cả kết quả xin thế nào thì vẫn bị tính là muộn"; sửa mockup ("đến lúc -> muộn", giá trị là phút; bỏ 2 dòng phụ); "Duyệt, làm thật"; sau đó "làm thêm … tab xin về sớm", "một giao diện chung, chứa switch 1 trong 3 … trong cùng 1 form", màu nghỉ đỏ / muộn vàng / sớm xanh; "Duyệt, lên prod".`

## Context

- Đơn xin nghỉ (Nghỉ & Công) có người duyệt (Leader, hoặc CEO với Leader) và HR theo dõi.
- Đơn nghỉ đã duyệt làm thay đổi bảng công: ngày đó thành P hoặc P/2 và trừ vào phép.
- Chưa có cách báo trước là sẽ đi muộn.

## Decision

**Bổ sung 22/12/2026 (người dùng: "ở chỗ xin nghỉ đang không xin nghỉ được nhiều ngày"):** đơn Nghỉ có **Từ ngày** và **Đến ngày** (tối đa 366 ngày). Nghỉ một ngày thì chọn **Buổi** như cũ; nghỉ nhiều ngày thì chọn riêng **Ngày đầu** (Cả ngày / Chỉ buổi chiều) và **Ngày cuối** (Cả ngày / Chỉ buổi sáng). Đến muộn, Về sớm, Ra ngoài và Làm remote vẫn chỉ một ngày.

**Bổ sung cùng ngày (17/12/2026), thay cách trình bày ở mục 1–2 bên dưới:**

- Một form chung có công tắc 3 lựa chọn **Nghỉ | Đến muộn | Về sớm**, tô màu nhạt: nghỉ đỏ, muộn vàng, sớm xanh.
- Hàng thứ hai của form lúc nào cũng có 2 ô:
  - ô 1 là **Ngày**;
  - ô 2 là **Buổi** (Cả ngày / Sáng / Chiều) khi xin nghỉ, hoặc **số phút** khi xin muộn / sớm.

  Ô "Buổi" thay cho ô tích Nghỉ nửa ngày và dòng "Tính … công".
- Lý do, người duyệt và HR theo dõi dùng chung cho cả 3 loại.
- Danh sách ghi nhãn **Xin nghỉ** (đỏ), **Đi muộn** (vàng), **Về sớm** (xanh).
- **Về sớm** theo đúng các quy tắc của Đến muộn: một ngày, số phút 1–480, mỗi ngày chỉ một đơn. Đơn này không bao giờ là nghỉ; bảng công vẫn tính về sớm.
- Máy chủ giữ các loại đơn trong danh mục `REQUEST_KINDS`. Thêm một loại mới gồm:
  - một dòng trong danh mục;
  - một giá trị trong ràng buộc CSDL;
  - một mục trong `KINDS` của form.
- Cột `late_minutes` giữ số phút của đơn theo giờ:
  - phút muộn với đơn Đến muộn;
  - phút sớm với đơn Về sớm.


1. Hộp "Xin nghỉ" có 2 tab: **Xin nghỉ** | **Xin đi muộn**.
2. Đơn xin đi muộn có các ô:
   - một **ngày**;
   - **Muộn** bao nhiêu **phút** (1–480);
   - **lý do**: Tắc đường, hỏng xe · Ốm, khám bệnh · Con ốm · Việc gia đình · Việc cá nhân · Khác;
   - **người duyệt** và **HR theo dõi**.

   Người duyệt, HR theo dõi, thông báo, sửa khi còn chờ và duyệt/từ chối dùng chung luồng của đơn nghỉ.
3. Đơn xin đi muộn **không bao giờ là nghỉ**. Dù chờ, đã duyệt hay bị từ chối:
   - bảng công vẫn tính muộn theo giờ chấm;
   - không thành P;
   - không trừ phép;
   - không vào Lịch nghỉ;
   - không thành "nghỉ" ở Hôm nay.
4. Một ngày chỉ có một đơn xin đi muộn đang chờ hoặc đã duyệt. Đơn đi muộn không bị chặn vì trùng ngày với đơn nghỉ.
5. Dữ liệu nằm trong bảng đơn nghỉ:
   - cột `kind` có giá trị `leave` hoặc `late`;
   - cột `late_minutes`;
   - ràng buộc ở CSDL (`schema/erp-leave-late.sql`).

## Options considered

- **Chung bảng và chung luồng đơn nghỉ (chọn).** Không phải viết lại luồng duyệt, quyền và thông báo. Mọi chỗ tính công chỉ cần lọc thêm `kind = 'leave'`.
- **Bảng và màn riêng.** Phải lặp lại luồng duyệt và quyền. Không chọn.

## Consequences

- Danh sách đơn ghi nhãn "Đi muộn" và "Muộn N phút". Cột Số ngày để "—".
- Khung phạt ở Lịch sử vẫn đếm ngày muộn như cũ.
- Rollback: đổi lại image trước. Cột mới để nguyên cũng không ảnh hưởng gì.

## Bổ sung 17/12/2026 (S3)

- Người dùng 17/12/2026: "tô màu thêm trường hợp về sớm ( nếu đã xin về sớm từ trước thì không bị trừ công ) tô màu xanh".
- Đơn **Về sớm đã duyệt**: ngày đó không tính về sớm và không cắt nửa công. Ô lịch ở Lịch sử tô xanh, chi tiết ngày ghi "Về sớm có phép". Bảng công không đánh dấu `s` cho ngày đó.
- Đơn Về sớm **chưa duyệt hoặc bị từ chối** vẫn tính về sớm như cũ. Đơn **Đến muộn** không đổi (vẫn tính muộn dù duyệt hay không).
- Hiện thực ở `clock_domain/views.ts` (đọc `kind = 'early' AND status = 'approved'`). Thay phần "không bao giờ đổi bảng công" ở trên chỉ cho đơn Về sớm đã duyệt.

## Bổ sung 18/12/2026: Ra ngoài, có phép / không phép, nghỉ không phép

Người dùng yêu cầu (18/12):
- "Bổ sung với trường hợp báo cáo quên check in, check out cho hcns duyệt. Xin đi muộn, xin ra ngoài".
- "Hcns duyệt thì tự động cập nhật vào bảng công".
- "Ko xin đi muộn mà check in muộn thì bị tính là đi muộn k phép. Ko xin nghỉ mà ko check in check out thì bị tính là nghỉ ko phép".

Người dùng đã duyệt mockup `output/mockups/cong-phep.html` ("Duyệt, làm thật") và chọn:
- KP ghi từ 18/12;
- hết phép thì giữ như cũ;
- Ra ngoài được nhiều đơn mỗi ngày.

**Đơn Ra ngoài** là loại thứ tư của form chung, `kind = 'out'`:
- Chỉ có ô số phút (1–480, cột `late_minutes`), không có ô Ngày. Đơn tính cho hôm nay.
- Mỗi ngày được gửi nhiều đơn.
- Duyệt và HR theo dõi như các loại đơn khác.
- Không phải nghỉ, nên Bảng công không đổi.

Schema: `schema/erp-leave-out.sql`.

**Bảng công có phép / không phép** (`autoMark`, `ABSENCE_POLICY` trong `clock_domain/views.ts`):
- `m` là muộn có phép: có đơn xin đi muộn đã duyệt. `mk` là muộn không phép: không có đơn, đơn đang chờ hoặc bị từ chối.
- `s` là về sớm có phép: có đơn đã duyệt và thực sự về sớm. `sk` là về sớm không phép.
- Cả 4 ký hiệu vẫn tính đủ công. Về sớm có phép vẫn không trừ công, như bổ sung của S3, nhưng nay Bảng công ghi `s` cho ngày đó (thay câu "Bảng công không đánh dấu `s`" ở bổ sung S3).
- `KP` là nghỉ không phép: ngày làm việc đã qua, không chấm, không có đơn nghỉ đã duyệt, tính từ 18/12/2026.
  - Không áp cho hôm nay, Chủ nhật và ngày lễ.
  - Đơn nghỉ còn chờ duyệt thì vẫn là `KP` cho tới khi được duyệt.
  - Đơn nghỉ đã duyệt mà hết phép thì giữ như cũ: ô trống, không phải `KP`.
- Có thêm 2 cột tổng: **Muộn/sớm KP** (số lần `mk` + `sk`) và **Nghỉ KP** (số ngày `KP`). HR sửa tay được như các cột khác.
- `m/s` giữ nguyên.

**Quên chấm** đã có sẵn từ trước, ở màn Giải trình quên chấm: HCNS duyệt thì giờ tự vào bảng công.

## Bổ sung 18/12/2026: Hủy đơn

Người dùng duyệt mockup `output/mockups/huy-don-nghi-20261218.html` ("Duyệt, làm thật").

- Áp cho mọi loại đơn. Trạng thái mới `cancelled` (Đã hủy); đơn vẫn ở trong danh sách, kèm người hủy, ngày hủy và lý do.
- Người gửi tự hủy đơn của mình, chờ duyệt hoặc đã duyệt, không cần ai duyệt lại. Người duyệt và HCNS theo dõi hủy được đơn đã duyệt, bắt buộc ghi lý do. HCNS không theo dõi đơn đó thì không hủy được.
- Chỉ hủy đơn từ đầu tháng này trở đi. Đơn tháng trước thì HCNS sửa ô trong Bảng công.
- Ngày remote chỉ hủy trước ngày đó; ngày Leader đã mở vẫn còn mở.
- Hộp hủy báo trước kết quả: trả lại bao nhiêu ngày phép, hoặc ngày đó thành không phép. Máy chủ tính bằng cách so Bảng công có và không có đơn đó (`cancelEffect`), nên không có luật tính riêng.
- Nhân sự tự hủy đơn đã duyệt: báo người duyệt và HCNS theo dõi. Người khác hủy: báo nhân sự kèm lý do. Tự hủy đơn đang chờ: không báo ai.

Schema: `schema/erp-leave-cancel.sql`. API: `GET` / `POST /api/v1/leave/requests/<id>/cancel/`. Mã: `leave_domain/cancel.ts`, `can_cancel_request` trong `access.ts`.

## Bổ sung 22/12/2026: gửi nhanh khi đang trên đường

Người dùng yêu cầu: đang đi đường gặp tắc thì xin đến muộn với ít lần bấm nhất.

- Form mới mở ra điền sẵn ngày hôm nay (giờ Việt Nam), vẫn đổi được ngày.
- Số phút điền sẵn: Đến muộn 20, Về sớm 30, Ra ngoài 15. Về sớm ít nhất 30 phút, Ra ngoài ít nhất 15 phút; máy chủ cũng kiểm (`least` trong `REQUEST_KINDS`).
- Đến muộn chọn sẵn lý do "Tắc đường, hỏng xe".
- Chấm công → Hôm nay có nút **Xin đến muộn** từ 7:30 đến trước 9:00 sáng (giờ Việt Nam) khi chưa chấm vào, mở thẳng form Đến muộn.
- Ô Hành chính nhân sự lấy người và thứ tự từ bảng `leave_domain_hrfollower`; người đầu là mặc định. Hiện là MRE054 (mặc định) và MRE062. Người ngoài bảng vẫn giữ quyền HCNS và vẫn xem đơn cũ đang theo dõi. Bảng rỗng hoặc không ai còn hợp lệ thì hiện mọi HCNS như trước.
- Sửa đơn cũ mà người theo dõi không còn trong ô thì chuyển sang người mặc định.

Schema: `schema/erp-leave-hr-follower-list.sql`, chạy trước khi đổi backend.
