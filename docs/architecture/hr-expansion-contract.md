# Contract HR mở rộng

MRERP sở hữu recruitment_domain và performance_domain. [Yêu cầu](../product/hr-expansion-requirements.md) và [OpenAPI](../../apps/mrerp/backend/openapi.yaml) là contract nghiệp vụ/API.

## Quyền

| Hành động | Staff | Leader | HR/CEO |
|---|---|---|---|
| Tạo/sửa/gửi tuyển | Không | Team lãnh đạo | Company |
| Duyệt tuyển | Không | Không | Company |
| Liên hệ/CV/pipeline/đóng tin | Không | Team lãnh đạo | Company |
| Convert Employee | Không | Không | Company |
| Tạo/chấm phiếu KPI | Không | Team lãnh đạo, không tự chấm | Không |
| Xem phiếu | Own đã chốt | Team + own đã chốt | Company |
| Xác nhận | Own đã chốt | Own đã chốt | Own đã chốt |
| Mở lại | Không | Không | Company |

performance_domain: PerformanceReview unique employee/month, PerformanceKPI và append-only PerformanceReviewRevision. Transaction khóa phiếu, so version trước ghi. API /api/v1/performance/reviews/ và finalize/acknowledge/reopen; /context/ chỉ tham khảo Task; /options/ trả nhân sự đủ điều kiện.

Tuyển dụng: requests PATCH/submit/review; openings close. /api/v1/public/recruitment/openings/ chỉ tin đã xuất bản, còn mở/chưa hết hạn; applications multipart nhận một CV. Throttle 5 submissions/IP/hour; cache Redis dùng chung khi MRERP_REDIS_URL được cấu hình, local single-process dùng memory. Reverse proxy phải cấu hình địa chỉ client tin cậy trước public deployment. Rate limit là giảm spam, không phải hàng rào chống DDoS.

Theo [ADR-0050](../decisions/0050-public-jd-and-minimal-application.md), multipart public chỉ bắt buộc full_name, cv và consent=true. email/phone/introduction tùy chọn, mặc định rỗng; không yêu cầu một kênh liên hệ. PublicOpening giữ jd_content (description snapshot đã duyệt) để tương thích; UI tin gắn JD dùng jd_view_url trong iframe để giữ layout gốc. jd_view_url chỉ nhận HTTPS host kết thúc `.larksuite.com`, đường dẫn `/docx/[A-Za-z0-9]+`, không userinfo/cổng khác 443 và không query/fragment; tài liệu phải company/chưa lưu trữ như jd_url. Không fetch Lark ở backend hoặc gửi CV/thông tin ứng viên vào iframe. Không tự dựng text khi frame lỗi; link JD gốc và form vẫn dùng được. Tin không gắn JD giữ cấu trúc legacy. Receipt chỉ xác nhận đã nhận hồ sơ, không chứa định danh ứng viên.

GET recruitment/options giữ positions.content tương thích, bổ sung positions.view_url cùng bộ kiểm URL. Tạo/gửi/duyệt yêu cầu gắn JD không bắt buộc description text-copy; vẫn kiểm JD trong scope/company/category/chưa lưu trữ và URL đã gắn. Public tin không hạn chỉ được lấy khi approved/published và có JD Document/URL; không mở tin legacy thiếu hạn. Không tự duyệt hoặc thay trạng thái bản ghi đang dùng.

[ADR-0052](../decisions/0052-local-static-jd-trial.md) bổ sung một trang thử HTML/CSS local riêng, không thay DTO hoặc thêm endpoint. Form kiểm GET public opening trước khi cho gửi, POST multipart vào cùng ứng tuyển hiện hành; server vẫn quyết định tin có được nhận hồ sơ. Template dùng CSP chỉ tài nguyên và API cùng origin, không nhúng Lark/script nguồn. Công cụ copy chỉ giữ tag/thuộc tính/CSS trình bày trong allow-list, bỏ metadata cộng tác và ánh xạ ảnh sang file local. Bản thử không phải cơ chế publish/retention production mới.

Theo [ADR-0053](../decisions/0053-static-jd-on-erp-careers.md), tin có registry snapshot được phục vụ trước SPA tại `GET/HEAD /careers/{slug}` (có/không slash cuối), bốn asset qua `/careers/{slug}/assets/{filename}`. Web server local dùng GET public opening hiện hành, không cookie/credential: 200 + slug/`jd_url` khớp mới trả snapshot; 403/404 hoặc nguồn không khớp trả 404, lỗi khác/timeout trả 503. Không cache kiểm tra trạng thái; response `no-store`. Backend vẫn quyết định khả năng công khai và nhận CV, không có REST API/permission/schema mới.

`static-careers.mjs` dùng middleware cho Vite dev/preview local, registry/checksum và năm file cố định đọc từ `MRERP_STATIC_JD_ROOT`, ngoài public và ngoài root filesystem được Vite cho đọc. Root được chỉ định mà thiếu registry, registry hỏng hoặc checksum sai thì dừng cấu hình. Không phục vụ registry/index qua URL asset, chặn traversal và truy cập Vite filesystem tới root snapshot. Không gọi Lark khi tải trang, không đọc database hoặc gửi thông tin ứng viên vào snapshot. [Runbook local](../operations/static-careers-local.md); production/VPS vẫn theo quyết định triển khai riêng.

ADR-0054 thay phần iframe/fallback của ADR-0050/0053 ở trên: registry v2 có `templates` theo `source_url`, mỗi entry có key an toàn, plaintext tương thích và checksum của năm file. Các slug đã duyệt dùng cùng template nếu cùng nguồn. Template dùng marker slug và được thay bằng slug đã xác nhận qua API. Tin legacy chỉ trở về SPA khi `jd_url` và `jd_content` đều rỗng; tin JD thiếu template trả 503, không nhúng Lark. Catalog được chuẩn bị riêng, backend/frontend mount read-only cùng deployment data. Backend bật `MRERP_RECRUITMENT_STATIC_REQUIRED=true` kiểm template trước submit/approve; public queryset loại JD ngoài company/lưu trữ hoặc nguồn không có catalog. Không ghi đè snapshot nội bộ của tin đã duyệt.

`GET /api/v1/recruitment/options/` giữ các field tương thích, thêm `positions.static_ready` và `positions.preview_url` cùng origin. `content` ưu tiên bản plaintext đã chuẩn bị. `GET /api/v1/recruitment/jd-preview/{document_id}/` yêu cầu account/employment hợp lệ, capability `create_hiring_request` và quyền đọc JD trong Documents; response chỉ có `uuid`, `title`, `url`, `static_ready`. Không trả path lưu trữ, CV hoặc Candidate.

`GET/HEAD /recruitment/jd-preview/{document_id}` và bốn asset dùng metadata API qua cookie phiên người xem, chỉ chuyển cookie tới backend MRERP cấu hình sẵn; không chuyển Authorization, không service credential/token URL. Trang/từng asset kiểm lại quyền. Preview bỏ toolbar ứng tuyển, box và JS ứng tuyển, CSP `frame-ancestors 'self'`, iframe sandbox chỉ `allow-same-origin`. Public vẫn không chuyển cookie và CSP chặn frame. Metadata/API lỗi không trả JD đã cache. Bản tĩnh thay đổi có chủ đích qua export/restart, không fetch Lark lúc đọc hoặc tự publish Documents.

Migration thêm cột nullable, giữ opening cũ không public. Permission migration cập nhật các group chuẩn hiện có và tạo permission cần thiết; seed_demo dùng cùng capability mapping. Không reset account/password hiện có.

## Bổ sung ADR-0021

Pipeline theo [ADR-0022](../decisions/0022-short-recruitment-pipeline.md): HiringRequest create/PATCH và DTO nội bộ thêm `utilization_plan` tùy chọn, tối đa 3.000 ký tự, chỉ sửa draft với ACL hiện có. Public DTO không trả field này. Stage mới chỉ có new/screening/interview/hired/rejected; chuyển interview→hired trực tiếp. `offer` gửi mới trả 400. Migration chuyển application offer→interview và tăng version; lịch sử transition offer giữ nguyên với nhãn lịch sử. Quyền convert-to-employee không thay đổi.

GET `/api/v1/performance/reviews/kpi-source/?employee_uuid=UUID&month=YYYY-MM` chỉ Leader được đánh giá Employee đó; trả cấu trúc KPI tháng liền trước, completion null/comment rỗng. GET reviews hỗ trợ employee_uuid, kết hợp ACL gốc, không mở draft cho Staff. Thông báo performance chốt/mở lại/xác nhận có dedup key theo version.

POST `/api/v1/recruitment/applications/{uuid}/interview/`: version, interview_at (ISO datetime có timezone hoặc null), interviewer_name (160), recruiter_note (2.000). MANAGE_CANDIDATES và Team scope; stale=409, hồ sơ kết thúc/ẩn danh=400. Không tự chuyển stage. GET quản lý Application trả ba trường; projection không có manage_candidates loại chúng. Public DTO không thay đổi. Opening nội bộ trả thêm hiring_request_deadline để phân biệt hết hạn. Notification hồ sơ mới/yêu cầu duyệt tới người có capability và scope tương ứng; không chứa PII ứng viên.

## Gia hạn tin tuyển - 17/10/2026

POST openings/{uuid}/renew/ nhận deadline và expected_updated_at. Cùng capability manage_candidates và scope như close; transaction khóa Opening/HiringRequest, kiểm approved/published, hạn mới hợp lệ; stale trả 409. Cập nhật deadline, status=open, closed_at=null, audit hạn cũ/mới. Opening DTO nội bộ thêm content, updated_at và public_available do server tính. Public DTO giữ nguyên, không lộ lý do/kế hoạch nội bộ.

## Monthly KPI milestone — ADR-0051

GET /api/v1/performance/milestones/?month=YYYY-MM: own + Team hiện hành theo capability; company review chỉ đọc. Trả registrations và actual/rate/bonus/provisional, không trả projection công ty chưa lọc. POST nhận month,target thuộc allow-list,note,version (0 khi tạo); luôn Employee của phiên, chỉ own capability; pending/approved không sửa. PATCH nhận uuid,version,action approve/return,reason; chỉ Leader có manage_team_reviews trong Team hiện hành, không tự duyệt, return bắt buộc lý do. Row lock/version ngăn ghi đè; lịch sử lưu actor/event/time/target/reason. Tài khoản và employment không hợp lệ bị từ chối. Một đăng ký mỗi Employee/tháng.

Kết quả đọc RankingSnapshot ERP do đồng bộ CRM API, Decimal; không đọc chéo DB. Rate v1 theo ADR-0051, làm tròn tiền đến đồng. Nguồn API trực tiếp hiện hành; null khác 0. Mốc đã duyệt dùng xác định shortfall/met. Tháng hiện tại/tương lai, thiếu complete, generation chờ hoặc sync lỗi => provisional. Không phải chứng từ chi thưởng hoặc bảng lương đã khóa.

Thông báo MonthlyMilestone được ghi cùng giao dịch submit/approve/return, kind và target_type performance, target_uuid là UUID đăng ký; dedup theo đăng ký, sự kiện, version và người nhận. Chỉ Leader hiện hành có quyền, tài khoản hoạt động và employment hợp lệ nhận yêu cầu duyệt. Request lỗi/stale không tạo thông báo.

### Monthly milestone overview — 03/11/2026

GET `/api/v1/performance/milestones/?month=YYYY-MM` bổ sung `overview` trong khi giữ nguyên `results` (chỉ đăng ký thật). Overview gồm nhân sự official/probation trong scope: OWN bản thân; MANAGE Team đang quản lý, không tự duyệt; COMPANY toàn công ty. Dòng chưa đăng ký có uuid/target null, status none, version 0, can_decide false; không ghi DB. Mỗi dòng bổ sung employee_code, sales và cpqc; thiếu nguồn trả null. Dữ liệu lấy từ cùng RankingSnapshot và công thức đang dùng, không gọi CRM trong request. Frontend tách tab Kết quả tháng / Phiếu đánh giá.

### Không có Team — sửa lỗi 10/11/2026

Overview chưa đăng ký vẫn trả dòng nhân sự trong scope khi chưa có Team: `team_name` rỗng, `uuid`/`target` null, `status=none`, `can_decide=false`; không tạo MonthlyMilestone trong database. `can_register=false` nếu chưa có Team hoặc Team không hoạt động, thống nhất điều kiện POST hiện có. Đăng ký đã lưu giữ Team lịch sử khi nhân sự rời Team; không gán lại hoặc sửa tiền, trạng thái, lịch sử.
