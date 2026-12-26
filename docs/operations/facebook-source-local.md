# Facebook source local

Quy trình hiện hành theo [ADR-0035](../decisions/0035-facebook-reader-isolation.md) và [reader contract](../architecture/facebook-reader-contract.md). Thay phần cấu hình token của ADR-0032/0034. Không thay Apps Script hoặc quyền Meta.

1. Dịch vụ `facebook-reader` dùng file token local đã có; CRM không nhận token. Endpoint nhập token trả 410. Không dùng launcher cũ để bỏ qua ranh giới này.
2. CEO mở `/crm/ads?tab=facebook`, kiểm tra kết nối và làm mới danh sách. Chọn tài khoản/kỳ rồi lấy dữ liệu. Mọi request nguồn qua mTLS reader; không có fallback trực tiếp.
3. Campaign Team: CEO mở `/crm/ads?tab=campaigns`, chọn Team, mở **Kết nối Facebook**, nhập rõ Account ID cần cấp. Leader chỉ chọn trong nguồn đã cấp. Ads chỉ xem/reset phạm vi bản thân.
4. Dữ liệu rỗng thành công là 0; lỗi hoặc thiếu phạm vi không là 0. Giữ snapshot cũ và thời điểm riêng. Chi phí nguồn chưa được đưa vào AdCost hoặc CPQC.

## Vận hành dịch vụ đọc

- Compose project `mrerp`, file `compose.yaml` + `compose.crm.yaml`. Reader không có cổng host, DB, Docker socket hoặc mount mã nguồn; UID 65532, filesystem read-only, bỏ capabilities.
- Chỉ reader mount `.secrets/facebook-token` read-only. File phải cho UID 65532 đọc (owner 65532, mode 0400 trên bind mount Linux); không mở quyền đọc cho mọi người. Không in nội dung file.
- Chứng thư sinh bởi `scripts/facebook_reader_certs.py`; server/client mount riêng. Leaf hết hạn sau 180 ngày. Thay cả bundle trong maintenance trước hạn, không tắt kiểm chứng TLS.
- Khi credential hết hạn, người quản lý cập nhật file riêng ngoài CRM và giữ owner/mode; file bind mount có thể giữ inode cũ nếu thay file atomic, cần recreate reader. Revision đổi; CEO kiểm tra/cấp lại nguồn để ghi revision mới, rồi reset. Không tự thay hoặc xin thêm quyền Meta.
- Backup riêng DB, token và chứng thư trước migration. Bản chuyển đổi nằm trong `backups/facebook-reader-20261014/`, bị Git bỏ qua. Dừng tác vụ trước chuyển; migration 0008 chỉ thêm tham chiếu source/revision.
- Chạy `scripts/check_reader_isolation.py` qua stdin trong cả CRM backend và worker. Tất cả kiểm tra phải đạt trước nghiệm thu. Kiểm tra frontend không phân giải reader và reader không công bố cổng.
- Reader lỗi: dừng lấy mới, giữ dữ liệu cũ. Rollback không được khôi phục mount token vào CRM hoặc direct Meta connector.

## Giới hạn

Token vẫn có quyền quản trị tại Meta. Hàng rào bảo vệ app/CRM, không bảo vệ trước quản trị máy/Docker hoặc reader bị chiếm quyền. API đọc dùng hạn mức Meta. Kết quả lấy được qua API và kết quả đối chiếu Ads Manager là hai bằng chứng riêng.

Xem [QA reader](../archive/testing/facebook-reader-qa-20261014.md). Không seed QA vào local, đổi tài khoản debug/pilot hoặc deploy công khai.

## Cập nhật 15/10/2026 — ADR-0038

Thay hướng dẫn file-mount token phía trên: reader mount thư mục `.secrets/facebook-source` tại `/run/meta` để atomic replace; chỉ thư mục secret writable. Token thật vẫn chỉ reader đọc. Không dùng launcher cũ (ghi đường dẫn cũ không còn hiệu lực).

Leader Thế Anh: Thống kê → nguồn CPQC Facebook + Đơn Sheet → chọn EDU → Kết nối & tiến độ Facebook. Dán token → Kiểm tra & lưu token. Ô xóa sau lưu/đóng; Lấy dữ liệu mới là thao tác riêng. Số Có dữ liệu và Đủ kỳ khác nhau; chi tiết cho biết từng tài khoản/ngày.

Designation UUID/Team đặt ở `.secrets/facebook-configurator-designation.json`, enabled=true; chỉ backend mount file này và client `.secrets/facebook-config-tls/client`. Reader mount server config TLS riêng tại `/run/config-tls`, cổng8444 không public. Sinh bundle bằng `python scripts/facebook_reader_certs.py --directory .secrets/facebook-config-tls`. Không tái sử dụng CA của reader8443. Trên Linux thư mục secret owner65532 mode0700, file0600; Windows giữ ACL chỉ tài khoản vận hành.

Nếu lưu mất phản hồi, chọn Kiểm tra lại kết nối đã lưu để reconcile revision, không cần dán lại. Reconcile kiểm Meta và quyền tài khoản trước cập nhật revision. Snapshot đã công bố được giữ. Rollback tắt designation/kênh cấu hình, không trả token cho CRM.
