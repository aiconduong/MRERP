# KPI tháng không có Team — 10/11/2026

Phạm vi: sửa lỗi 500 của GET `/api/v1/performance/milestones/`, nghiệm thu VPS test bằng MRE0. Không đổi quyền, công thức, schema hoặc dữ liệu KPI đã lưu.

## Nguyên nhân và bản sửa

Overview dựng `MonthlyMilestone` **chưa lưu** cho người chưa đăng ký. Employee được phép chưa có Team nhưng FK `MonthlyMilestone.team` bắt buộc; đọc `row.team` ngay trong điều kiện ternary gây `RelatedObjectDoesNotExist`. Không phải bằng chứng database có phiếu KPI hỏng.

Kiểm `row.team_id` trước khi đọc quan hệ. Dòng chưa đăng ký/no-Team giữ team_name rỗng, uuid/target null, status none, can_decide false. can_register phản ánh điều kiện Team tồn tại và active như POST hiện hành. Phiếu lịch sử giữ nguyên Team đã đăng ký dù nhân sự rời Team.

## Bằng chứng

- Image cũ `mrerp-vps:test-20261110`: regression no-Team mới tái hiện đúng exception.
- Container QA network none, không mount dữ liệu/config thật; chạy `python manage.py test performance_domain --noinput`: 18 bài, 17 đạt, 1 skip do cần PostgreSQL cho row-lock concurrency. Không dùng skip để tuyên bố nghiệm thu concurrency.
- Kiểm thử mới: Staff/CEO đọc no-Team; Leader không thấy nhân sự ngoài scope; GET không tạo phiếu; POST no-Team/inactive-Team vẫn 403; giữ nguyên toàn bộ phiếu cũ sau mất Team, Leader không được duyệt ngoài scope.
- Build image mới từ đúng image VPS cũ, chỉ COPY milestones.py và test_milestones.py: `mrerp-vps:kpi-no-team-20261110`. Backend được recreate; không bật worker/Beat hoặc thay CRM/frontend.
- Sao lưu ERP trước triển khai; so count/hash toàn bộ hàng của 14 bảng `people_domain_*` và `performance_domain_*` trước/sau: giống nhau. Không migration/reset.
- HTTPS đăng nhập MRE0: 200. KPI 2026-10, 2026-11, 2026-12 đều 200; mỗi overview 78 dòng; results lần lượt 1/2/0. MRE0 có team_name rỗng, uuid/target null, status none, can_decide false, can_register false.

## Rollback

Trên VPS: `/home/admin/mrerp-vps-test/kpi-fix-20261110/backup` chứa dump, deploy.env cũ và fingerprint trước/sau. Khôi phục riêng `ERP_VPS_IMAGE=mrerp-vps:test-20261110` trong release/deploy.env rồi `./dc up -d --no-deps --no-build backend`. Không restore database vì bản sửa không thay schema/data và cần giữ các giao dịch mới.

## Nghiệm thu giao diện và kiểm tra tài liệu

Đăng nhập lại MRE0 trên HTTPS VPS, mở Đánh giá nhân sự → Kết quả tháng 11: bảng tải được, không còn thông báo lỗi; các mốc đã lưu vẫn hiện, Administrator MRE0 chưa có Team hiển thị Chưa đăng ký. Ảnh: `output/kpi-fix-20261110/mre0-kpi-fixed.jpg`.

`git diff --check` đạt. `python -X utf8 scripts/check_docs.py` còn 10 lỗi whitespace trong 4 file error-context.md sinh sẵn ở frontend/test-results, ngoài phạm vi bản sửa; không thay các artifact đó. Python hệ thống thiếu defusedxml nên kiểm thử backend được chuyển sang container QA image VPS đầy đủ dependency, không cài thêm vào máy người dùng.

## Nghiệm thu bổ sung PostgreSQL và MRE0

PostgreSQL 16 QA cô lập: 18/18 bài performance_domain đạt trong 32,839 giây, không skip. Hai thread sửa cùng phiên bản cho đúng một HTTP 200 và một HTTP 409, version cuối bằng 2. Database tmpfs/network internal riêng, không mount dữ liệu nghiệp vụ; đã gỡ container và network QA.

MRE0 trên HTTPS VPS: 56/56 endpoint đọc trả HTTP 200 khi dùng đủ tham số hợp lệ; không gặp 500/403. Chi tiết: output/admin-qa-20261110/api-audit.json. Không thực hiện thao tác ghi nghiệp vụ trong lượt rà này.

Giới hạn đã xác định:

- Facebook configuration có can_configure=false: chỉ Leader vận hành được chỉ định được cấu hình nguồn. MRE0 không có toàn quyền tuyệt đối tại chức năng này.
- MRE0 chưa có Team nên không tự đăng ký KPI; vẫn xem overview được. Quyền tự sửa cấp quyền/tài khoản có bảo vệ riêng.
- Snapshot Test tháng 11 pending/stale; Ads không pending/stale. Chưa nghiệm thu đồng bộ Test, không phải lỗi quyền xem.
- Lịch Facebook EDU tắt, coverage chưa đầy đủ. VPS không chạy worker/Beat tổng hoặc reader Facebook; chỉ chạy worker webhook. Không bật nguồn hoặc sửa snapshot trong lượt rà.

Dữ liệu nghiệp vụ giữ nguyên; login/logout có thể tạo audit phiên. Kiểm thử ghi đồng thời chạy riêng trong QA, không tuyên bố đã thử mọi thao tác ghi thực tế trên VPS.
