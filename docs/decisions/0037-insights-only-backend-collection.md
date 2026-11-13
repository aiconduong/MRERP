# ADR-0037 — Lấy CPQC nhẹ và tiếp tục tại backend

**Cập nhật được duyệt 12/11/2026:** người dùng yêu cầu phạm vi dữ liệu CPQC tương tự Apps Script: ngày, tên tài khoản, tên campaign và chi phí. Các job `insights_only` không yêu cầu `actions`, lượt đăng ký hoặc tham số attribution của chuyển đổi nữa. Giữ ID tài khoản/campaign, ngày kết thúc và tiền tệ làm khóa/kiểm tra kỹ thuật; tên tài khoản dùng metadata hiện có. Không đổi lịch, danh sách tài khoản, phạm vi ngày, quota hoặc kiểm quyền/revision. Job mới không lấy chuyển đổi phải ghi không có dữ liệu (`null`), không ghi 0 lượt đăng ký. Snapshot cũ và job đã thu thập vẫn được giữ. Luồng Campaign đầy đủ giữ contract riêng.

**Cập nhật 26/10/2026:** phần lịch đêm và quyền công bố không có phiên người dùng bên dưới được thay bởi [ADR-0055](0055-configurable-crm-daily-collection.md), đã được người dùng duyệt.

**Bổ sung duyệt trực tiếp 26/10/2026:** CEO được xem tiến độ, tạm dừng và tiếp tục collection trong phạm vi toàn công ty; Leader được làm các thao tác này cho Team mình, kể cả đợt do người khác tạo. Mọi lần gọi kiểm lại scope/account/employment hiện hành ở server. Ads vẫn chỉ điều khiển đợt của mình. Công bố và kết thúc đợt vẫn thuộc người tạo; UI không tự công bố đợt của người khác. Không bật lịch 02:00 trong thay đổi này.

**Bổ sung duyệt trực tiếp 23/10/2026:** điều tiết request theo usage headers, giữ checkpoint và luân phiên tài khoản chưa thử/lần thử cũ nhất sau cooldown. Lỗi tạm thời đạt ba lần không chặn các tài khoản còn có thể thử; chỉ chuyển blocked khi không còn tài khoản có thể chạy. Lỗi token/quyền/revision/dữ liệu vẫn chặn ngay. Không vượt cooldown toàn nguồn, không công bố thiếu, không thay giao diện. Lịch đêm 02:00 Asia/Ho_Chi_Minh mới được duyệt lập kế hoạch mockup, chưa bật; cơ chế công bố không có phiên người dùng còn phải thiết kế/duyệt.

- Status: `Accepted`
- Date: `2026-10-15`
- Approval: Người dùng yêu cầu chỉ lấy tên campaign và chi phí theo ngày, chưa cần danh mục không phát sinh; chạy backend và tiếp tục sau gián đoạn.

Bổ sung 13/11/2026: [ADR-0077](0077-bounded-cpqc-group-read.md) cho phép CPQC scheduled thu thập tối đa 3 tài khoản cùng kỳ trong một request reader, kiểm quyền đầu/cuối nhóm. Mỗi tài khoản vẫn có checkpoint riêng; publication và luồng khác giữ nguyên.

Luồng CPQC bổ sung đợt thu thập bền trong database CRM, chỉ gọi Insights campaign/ngày qua reader hiện có. Giữ ID campaign, ID tài khoản, ngày, tiền tệ để chống trùng và xác minh nguồn; không đọc danh mục campaign. Metadata tài khoản và kiểm tra quyền/revision vẫn bắt buộc. Luồng Campaign đầy đủ và nguồn CEO không thay đổi.

Worker lấy từng tài khoản, lưu checkpoint sau mỗi tài khoản hoàn tất. Beat đánh thức đợt đến hạn, phục hồi sau queue lỗi hoặc worker dừng; không tạo lịch lấy mới hàng đêm. Lỗi giữa các trang thử lại tài khoản đó từ đầu, không công bố trang thiếu. Không lưu cursor lâu dài vì không coi cursor Meta là snapshot bất biến. Token/quyền/revision lỗi dừng; quota chờ retry_at; lỗi tạm thời tối đa ba lần/tài khoản trước khi yêu cầu tiếp tục rõ ràng. Lease ngăn hai worker xử lý cùng đợt. Đợt tối đa bảy ngày, mỗi tác vụ tài khoản tối đa mười phút.

Không thay ADR-0034 về xác minh ERP khi công bố: backend tự thu thập đến ready kể cả trình duyệt đóng; khi người dùng mở trang, POST công bố kiểm lại phiên/grant/employment/scope và revision. Không lưu cookie để giả phiên, không chọn service authentication mới. Chưa có quyền công bố tự động không người dùng; đó là phần cần quyết định trước lịch đêm hoàn toàn tự động.

Giữ coverage/ngày và Decimal hiện hành. Lỗi giữ dữ liệu đã công bố. Không cộng nhiều snapshot; không công bố tổng CPQC thiếu nguồn. Không thay nguồn Sheet, doanh số, số đơn, tỷ giá hay bố cục bảng. Danh mục không phát sinh chỉ có ở luồng Campaign đầy đủ.

Nguồn chuẩn: [contract](../architecture/facebook-campaigns-contract.md), [vận hành](../operations/campaign-cpqc.md). Migration bổ sung và backup CRM trước triển khai; rollback dừng dispatcher, giữ schema và báo cáo cũ.
