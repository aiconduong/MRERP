# Đề xuất chuyển MRERP/CRM lên VPS sau nghiệm thu webhook local

Trạng thái: **Đề xuất mục tiêu**, chưa duyệt triển khai production. Ngày 07/11/2026.
Không thay trạng thái OD-01/02/09/11/15/19/21. Không bỏ production guard, cấp quyền nhân sự, mở Internet hay đổi cấu hình Webcake trong bước lập đề xuất.

## Mục tiêu và bằng chứng local

Nhân sự dùng tài khoản Webcake riêng, gắn cùng cấu hình API EDU, trường `fields.radio.ads` xác định người hưởng doanh số. Không cần nhân sự đăng nhập CRM để webhook hoạt động. Leader/CEO có quyền hiện hành xem kết quả; quyền Ads của LINHTX/DIEPEDU vẫn chưa được cấp, không coi việc cấp quyền là điều kiện kết nối.

Hai tài khoản thật và page giả mới đã được kiểm chứng bằng POST thật; số tiền PHP, ship riêng, ngày và nhân sự đúng; Thống kê đang mở tự cập nhật. Phát lại kỹ thuật không tăng tiền. Chi tiết, receipt và giới hạn ở [bằng chứng local](../testing/webcake-recovery-20261107.md). Không coi đây là bảo đảm nhà cung cấp giao lại khi mạng lỗi hoặc mọi nhân sự/page đã nghiệm thu.

Người dùng cho phép bắt đầu từ doanh số 0 cho chuyển mới. Giữ dữ liệu cũ, không reset, không tác động Sheet/Apps Script. Không thao tác page quảng cáo thật.

## Thiết kế đề xuất để duyệt

1. **Một VPS ERP/CRM riêng**, giữ database và credential tách biệt như local; ASSETCONTROL hiện có giữ nguyên. Frontend build ngoài VPS, toàn bộ backend/worker/Beat dùng cùng release digest theo từng product. Không chạy Vite dev server ở production.
2. **Keycloak** tiếp nối pilot ADR-0030, database riêng, OIDC Code + PKCE, token phía server. Không mock/chuyển vai trò ở production. Quyền nghiệp vụ vẫn thuộc ERP, không chuyển Team/capability sang Webcake.
3. **Tài khoản:** giữ Employee/Team UUID. Provision subject mới qua adapter đã có với audit; đối chiếu danh sách liên kết trước mở đăng nhập. Không sao chép mật khẩu mock hoặc ghép bằng email. Phương thức phát credential/reset cần chốt trước migration tài khoản; không gửi mật khẩu qua chat.
4. **Phiên:** giữ idle 30 phút/tối đa 8 giờ và fail-closed khi IdP không xác minh được, theo pilot. Careers công khai vẫn độc lập Identity. Kiểm thử thu hồi/khóa/nghỉ việc trước mở người dùng.
5. **ERP–CRM nội bộ:** xác minh phiên qua context API như hiện tại nhưng chỉ mạng nội bộ, xác thực dịch vụ riêng và ràng buộc purpose/audience; không đưa credential người dùng vào URL. Đề xuất tái sử dụng mô hình yêu cầu ký thời hạn 30 giây đã dùng trong local cho các kênh nền, khóa riêng theo hướng/purpose. Phải chốt và kiểm thử replay/rotation trước bật production; không mặc nhiên coi approval local bao gồm VPS.
6. **HTTPS:** reverse proxy cố định cho app/API, TLS tự gia hạn. Endpoint Webcake công khai chỉ nhận POST tại đường dẫn đã cấu hình; API quản trị vẫn cần phiên/quyền. Domain app và Identity phải được cung cấp trước phát hành. Không dùng Quick Tunnel làm endpoint vận hành.
7. **Cấu hình:** khóa/blacklist/Team/FX/TLS reader nằm ngoài image và Git, mount tối thiểu theo service; giữ bản backup mã hóa ngoài VPS. Khóa không in log. Đổi URL không đổi định danh tổ chức/page/đơn. Khóa tích hợp cũ giữ trong giai đoạn chuyển có kiểm soát; lịch rotation là phần cần duyệt, không tự xoay trong cutover.
8. **Đường công khai tuyển dụng:** chuyển đầy đủ middleware JD, kiểm tra tin mở, preview quyền hạn và nhận hồ sơ sang release production trước thay frontend; không chỉ đưa dist lên proxy rồi bỏ kiểm tra.
9. **Chuyển dữ liệu:** restore thử project riêng, worker/lịch và gọi nguồn bên ngoài tắt. So sánh inbox, ledger, Order, tổng từng người/ngày/tiền tệ, UUID, quyền và media. Chỉ một nơi chạy lịch/ghi dữ liệu khi cutover.
10. **Không mất đơn khi đổi endpoint:** cần thử đường chuyển tiếp có lưu bền vững hoặc cơ chế nguồn giao lại đã chứng minh. Quick Tunnel cũ không phải cơ chế giao nhận bảo đảm. Không đổi tất cả cấu hình Webcake trước khi VPS nhận POST thật, chống trùng và khôi phục sau reboot đạt. Đơn nhận trong cửa sổ chuyển phải được đối chiếu, không giả định success phía Webcake là đủ.

## Các cổng nghiệm thu

| Phần | Bằng chứng phải có | Hiện tại |
|---|---|---|
| Local nhiều tài khoản/page | POST thật, đúng người/ngày/tiền, UI tự cập nhật | LINHTX/DIEPEDU và page giả mới đã chứng minh |
| Gửi lại | Một receipt/Order, tổng không tăng | Replay kỹ thuật đạt; Webcake redelivery chưa bảo đảm |
| Quyền | Ngoài Team/Ads/khóa tài khoản và che liên hệ khách | QA; không cấp quyền mới cho người thật |
| Production Identity | Login/logout/revoke/IdP outage trên cấu hình production | Chưa triển khai, guard đang chặn |
| Candidate release | Image pin, cấu hình bền vững, worker cùng phiên bản | Có candidate, chưa phải release production |
| VPS/domain | Host, DNS, TLS và quyền triển khai được cấp | Người dùng chưa có VPS |
| Cutover | Backup/restore drill, một writer, rollback sau phát sinh ghi | Checklist có; chưa diễn tập toàn bộ |
| Endpoint cuối | POST thật từ page giả tới HTTPS VPS, UI tự cập nhật | Chưa có |

## Không được bỏ qua

Không xóa guard local-only để vượt qua bước lựa chọn production. Không dùng tài khoản CEO như dịch vụ nền; không đọc chéo DB; không thay mapping/tỷ giá/CPQC khi chuyển máy. Không bật pull Webcake bằng token đăng nhập. Không gửi đơn lên link chạy quảng cáo thật. Không truy cập hoặc sửa Apps Script/Sheet.

Tham chiếu: [candidate](../../../ops/vps/README.md), [OD đang mở](../../decisions/open-decisions.md), [ADR-0030](../../decisions/0030-keycloak-local-pilot.md), [vận hành Webcake](../../operations/webcake-test.md).
