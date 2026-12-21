# ADR-0138: Team chưa nối webhook Webcake nhận đơn Webcake từ POS

- Status: `Accepted`
- Date: `2026-12-04`
- Deciders: Người dùng, 04/12/2026. Người dùng xem 2 cách nối đơn smartlivingmy.store và homewarehub.my (CRM đọc từ POS, hoặc Leader nối webhook Webcake) rồi trả lời "CRM đọc từ POS".
- Related source of truth: [CRM contract](../architecture/crm-contract.md), [ADR-0111](0111-ladipage-orders-from-pancake-pos.md), [ADR-0133](0133-pos-campaign-as-ads-code.md), [ADR-0134](0134-pos-canceled-orders-auto-excluded.md)
- Related open decision: `Không có`
- Supersedes: một phần [ADR-0111](0111-ladipage-orders-from-pancake-pos.md) (đơn Webcake trên POS luôn bị bỏ qua).
- Superseded by: `Không có`
- Status rationale: Người dùng duyệt ngày 04/12/2026.

## Context

- So từng đơn Malaysia 01–04/12/2026: Sheet có 118 đơn, CRM tính 56. Có 33 đơn không về CRM: smartlivingmy.store 25, homewarehub.my 5, shopveluxa 3.
- Đơn của các trang này nằm trong shop POS Malaysia mà CRM đang đọc, nhưng do Webcake tạo. ADR-0111 bỏ qua đơn Webcake trên POS, vì EDU và Trend nhận đơn Webcake qua webhook; đọc cả hai đường sẽ đếm trùng.
- Malaysia không có webhook Webcake nào, nên các đơn này không vào CRM bằng đường nào. Chi phí quảng cáo của các trang đó (ví dụ tài khoản MALAY 09) vẫn được tính, nên %CPQC Malaysia bị đẩy lên gấp đôi.
- Kết nối POS của mỗi Team đã có ô "chỉ nhận đơn LadiPage" (`only_ladipage`, mặc định bật) nhưng bộ đọc chưa dùng ô này.

## Decision

- Team tắt "chỉ nhận đơn LadiPage" thì bộ đọc POS nhận cả đơn Webcake trên POS, qua đúng đường nhận đơn POS thường (trang, mã Ads theo campaign trên link, khách lặp, danh sách đen, đơn đã hủy theo ADR-0134).
- Ô chọn chung của form Webcake (`radio_input_N`) không dùng làm giá hay mã. Giá lấy từ tiền COD của POS như đơn LadiPage không có giá; đơn chưa có giá chờ sale đặt giá. Với đơn Webcake, link trong ghi chú (ví dụ `?fbclid=12…`) không được coi là giá đã ghi sẵn. Lần chạy thử 04/12 cho thấy lỗi này làm 24 đơn Malaysia có tiền COD bị bỏ lỡ. Đơn LadiPage giữ luật cũ.
- Team còn bật ô này (mặc định, gồm EDU, Thái, Trend) giữ nguyên: đơn Webcake trên POS vẫn bỏ qua.
- Ngày 04/12/2026 tắt ô này cho Malaysia, có Audit `pos.settings`.
- Sửa lỗi 18/12/2026: đơn có link xem trước `www.webcake.me/preview/<mã page>` là đơn Webcake dù POS ghi nguồn khác. Team còn bật ô thì bỏ qua (webhook nhận); Team đã tắt ô thì nhận với đúng mã page trong link. Trước đó một đơn như vậy làm bộ đọc dừng cả shop. Lỗi ngoài dự kiến khi đọc shop nay hiện ở cột trạng thái của shop.
- Đơn từ trước: lệnh `apply_pos_webcake --team … --from … [--commit]` đọc lại POS, chỉ gửi đơn Webcake CRM chưa có; mặc định chạy thử; in số đơn theo loại và theo trang, không in SĐT hay tên khách. Chạy ở image history worker.

## Consequences

- Đơn smartlivingmy.store, homewarehub.my và các trang Webcake khác của Malaysia vào doanh số; %CPQC Malaysia gần với Sheet hơn. Đơn đã hủy trên POS vẫn không có doanh số.
- Nếu sau này Malaysia nối thêm webhook Webcake, phải bật lại "chỉ nhận đơn LadiPage" trước, kẻo đếm trùng.
- Rollback: bật lại ô cho Malaysia và trả bản trước. Đơn đã nhận giữ nguyên; Audit giữ dấu vết.
