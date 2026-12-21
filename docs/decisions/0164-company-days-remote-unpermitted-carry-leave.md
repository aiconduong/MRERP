# ADR-0164: Ngày nghỉ chung, Làm remote, không phép ở Lịch sử, phép cộng dồn

- Status: `Accepted`
- Date: `2026-12-18`
- Deciders: `Người dùng (chủ sản phẩm)`
- Related source of truth: `apps/node-backend/packages/erp/src/leave_domain/company_days.ts`, `apps/node-backend/packages/erp/src/leave_domain/remote.ts`, `apps/node-backend/packages/erp/src/clock_domain/leave_balance.ts`, `apps/node-backend/schema/erp-leave-company-remote.sql`
- Related open decision: `Không có`
- Supersedes: `Luật phép "1 ngày mỗi tháng, không cộng dồn" (16/12/2026) từ tháng 01/2027`
- Superseded by: `Không có`
- Status rationale: `Người dùng 18/12/2026 gửi yêu cầu, trả lời 4 câu hỏi (công cho người nghỉ; Leader mở trước; cộng dồn từ tháng 1/2027; về 0 đầu năm), duyệt mockup output/mockups/nghi-chung-remote-20261218.html bằng "Duyệt, làm thật".`

## Context

- HR chưa có chỗ khai ngày cả công ty nghỉ. Bảng `leave_domain_publicholiday` chỉ được đọc, không có màn quản lý, và ngày lễ nào cũng là 1 công cho mọi người.
- Làm remote hiện là chế độ cố định của từng người do HR đặt. Chưa có cách xin remote một ngày.
- Bảng công đã phân biệt có phép / không phép (mk, sk, KP) từ 18/12/2026, nhưng nhân sự không thấy ở Lịch sử chấm công.
- Phép: 1 ngày mỗi tháng cho nhân sự Chính thức, không dùng thì mất.

## Decision

### 1. Ngày nghỉ chung

- HR và CEO (quyền mới `leave_domain.manage_company_days`) khai ở tab **Ngày nghỉ chung** trong Nghỉ phép: tên, từ ngày – đến ngày, áp dụng cho Thử việc và/hoặc Chính thức, cách tính.
- Sửa được ngày đã khai (người dùng yêu cầu 19/12/2026): `PUT /api/v1/leave/company-days/<uuid>/`, kiểm như khi thêm, không tự trùng với chính nó; người đã nghỉ việc có tên sẵn thì được giữ; Audit ghi trước và sau.
- Cách tính: **số công mỗi ngày do HR điền** (lớn hơn 0, tối đa 10, một số lẻ; người dùng yêu cầu 19/12/2026, thay ba mức 1 / 1,5 / 2) hoặc **Trừ ngày phép**.
- Người thuộc nhóm được chọn, cách tính theo công:
  - Bảng công ghi `L`, cột Lễ cộng đúng số công đã chọn.
  - Lịch sử ghi "Nghỉ lễ · 1,5 công".
  - Ngày đó không vào công chuẩn, không bao giờ là KP.
  - Chấm công trong ngày đó không cộng thêm công.
- Người thuộc nhóm được chọn, cách tính Trừ ngày phép:
  - Ngày đó là một ngày nghỉ phép đã duyệt: Bảng công ghi `P` và trừ 1 ngày phép.
  - Hết phép thì nghỉ không tính công, không phải KP.
- Người không thuộc nhóm được chọn: nghỉ không tính công, không phải KP. Nếu có chấm công thì ngày đó tính như ngày làm bình thường.
- Chủ nhật nằm trong khoảng ngày không được tính gì (Bảng công vốn không đếm Chủ nhật).
- Hai ngày nghỉ chung không được trùng ngày nhau.
- Đơn nghỉ cá nhân trùng ngày nghỉ chung tính theo công thì không bị trừ phép ngày đó.
- Ngày lễ cũ trong `leave_domain_publicholiday` giữ nguyên cách tính (1 công, mọi người).

### 2. Làm remote

- Leader mở trước cho từng người, từng ngày (nút **Cho làm remote**). HR và CEO mở được cho bất kỳ ai. Người không có Leader thì CEO hoặc HR mở.
- Không ai tự mở cho mình. Chỉ mở cho hôm nay hoặc ngày sau, không mở Chủ nhật.
- Chỉ khi có ngày đã mở, form Xin phép của người đó mới có lựa chọn **Làm remote**, và chỉ chọn được các ngày đã mở.
- Bấm Xác nhận là đơn ở trạng thái Đã duyệt ngay (người duyệt là người đã mở). HR theo dõi vẫn nhận thông báo.
- Ngày đã xác nhận remote: chấm công bằng điện thoại không cần wifi công ty, lần chấm ghi chế độ Remote, công tính như ngày thường. Lịch sử có nhãn Remote.
- Người mở thu hồi được khi người kia chưa xác nhận.
- Loại đơn mới `remote` trong `REQUEST_KINDS`. Không phải nghỉ: không trừ phép, không đổi ký hiệu Bảng công.

### 3. Không phép ở Lịch sử chấm công

- Lịch sử thêm hai ô **M/S KP** (muộn/sớm không phép) và **Nghỉ KP**.
- Mỗi ngày có nhãn: Muộn có phép / Muộn không phép, Sớm không phép, Nghỉ không phép.
- Số và nhãn lấy đúng từ ký hiệu của Bảng công (mk, sk, KP), kể cả ô HR đã sửa và tổng HR đã gõ. Hai màn luôn bằng nhau.

### 4. Phép cộng dồn

- Từ tháng 01/2027: nhân sự Chính thức được cộng 1 ngày phép mỗi tháng, chưa dùng thì chuyển sang tháng sau.
- Ngày 01/01 hằng năm số tồn về 0.
- Tháng 12/2026 giữ luật cũ (1 ngày, không cộng dồn).
- Người lên Chính thức giữa năm được cộng từ tháng lên Chính thức (lấy từ lịch sử chuyển trạng thái `people_domain_employmenttransition`). Không có lịch sử thì tính từ tháng 1.
- Phép đã dùng của một tháng trước = ô `P` / `P/2` HR đã sửa trong Bảng công nếu có, không thì đơn nghỉ đã duyệt và ngày nghỉ chung Trừ phép, tối đa bằng số phép còn lúc đó. Ngày nghỉ quá số phép không ăn vào phép tháng sau.
- Lịch sử ghi "Phép còn lại" kèm "cộng N · dùng M" của năm.

## Consequences

- Thêm bảng `leave_domain_companyday`, `leave_domain_remotegrant`; ràng buộc loại đơn thêm `remote`; quyền `manage_company_days` cấp sẵn cho CEO và HCNS trong ma trận.
- Ô Bảng công có thêm `credit` khi ngày lễ khác 1 công. Tổng cột Lễ nhân theo `credit`.
- Sửa hoặc xóa ngày nghỉ chung trong quá khứ làm Bảng công tháng đó đổi theo. Mỗi lần thêm / xóa có Audit.
- Ngày muộn và về sớm cùng lúc (`m/s`) vẫn không đếm vào M/S KP, như Bảng công hiện tại.
- Payroll và máy chấm công vẫn ngoài phạm vi.

## Lựa chọn do người hiện thực tự quyết (người dùng có thể đổi)

- Hết phép hoặc ngoài nhóm áp dụng: nghỉ không tính công, không KP.
- Chấm công trong ngày nghỉ chung tính công không cộng thêm.
- Đã xác nhận remote thì không thu hồi trên màn hình.
- Chỉ HR/CEO thấy tab Ngày nghỉ chung; nhân sự thấy qua Lịch sử.

## Bổ sung 18/12/2026: chọn từng nhân sự

Người dùng: "ngoài việc chọn chính thức hay thử việc thì có thể chọn cụ thể từng nhân sự nữa". Người dùng duyệt mockup `output/mockups/nghi-chung-tung-nhan-su-20261218.html`, lên prod 18/12/2026 (`days-20261218`).

- Áp dụng cho có thêm **Từng nhân sự**, dùng riêng hoặc cùng Thử việc / Chính thức. Cột `people` (schema/erp-leave-company-people.sql).
- Chỉ chọn từng nhân sự: ngày đó chỉ áp cho những người được chọn. Người khác đi làm bình thường, công chuẩn của họ không đổi.
- Chọn nhóm và thêm người: người được thêm tính như nhóm; phần còn lại giữ luật cũ (nghỉ không tính công).
- Một ngày có thể vừa có ngày nghỉ của nhóm, vừa có ngày nghỉ riêng cho từng người; người được chọn tên thì theo ngày riêng. Một người không có hai ngày riêng trùng nhau.
- Người Thử việc được chọn với cách tính Trừ ngày phép: nghỉ không tính công (họ không có phép).

## Bổ sung 18/12/2026: phép đã dùng lấy từ Bảng công

Người dùng: "Sửa lỗi này" (có đơn nghỉ đã duyệt nhưng hôm đó vẫn đi làm thì tháng sau vẫn mất 1 ngày phép). Đang chạy trên prod từ `days-20261218`.

- Phép mang sang tháng sau tính từ chính ký hiệu Bảng công của các tháng trước: `P` trừ 1, `P/2` trừ 0,5, ký hiệu khác không trừ. Không còn cách tính riêng theo đơn nghỉ.
- Đơn nghỉ cả ngày đã duyệt mà vẫn đi làm (`x`, `m`, `mk`, `s`, `sk`, `m/s`): không trừ phép và không hiện "ngày ngoài phép".
- Chưa đổi: đơn nghỉ nửa ngày mà đi làm cả ngày vẫn ghi `P/2` và trừ 0,5 ngày.

## Bổ sung 18/12/2026: remote nửa ngày

Người dùng: "tại sao lại không cho làm remote nửa ngày", chọn "Làm cả hai" (người mở và người xin). Mockup `output/mockups/lam-remote-nua-ngay-20261218.html` được duyệt ("Duyệt, lên prod"), lên prod 18/12/2026 (`half-20261218`).

- Người mở chọn Cả ngày, Buổi sáng hoặc Buổi chiều. Cột `period` ở `leave_domain_remotegrant` (schema/erp-leave-remote-half.sql); ngày đã mở trước đó là Cả ngày.
- Mở cả ngày thì người xin chọn cả ngày hoặc một buổi. Mở một buổi thì chỉ xác nhận được đúng buổi đó. Mỗi ngày xác nhận một lần.
- Buổi remote không cần wifi công ty, buổi còn lại cần. Remote sáng tính tới giờ vào ca chiều, remote chiều tính từ giờ hết ca sáng (theo Thiết lập), nên giờ nghỉ trưa thuộc cả hai.
- Công tính như ngày thường, không trừ phép. Lịch sử ghi "Remote sáng" hoặc "Remote chiều".
