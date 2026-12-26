// ADR-0161: rows of the permission matrix. Only these permissions are shown and can be toggled; every permission the
// old People groups granted on prod (16/12/2026) has a row. Labels are what people read, codes are what the server checks.
import { ASSIGN_SENSITIVE_ROLE, HANDLE_FEEDBACK, HR_OPERATIONS, MANAGE_ACCESS, MANAGE_JOINED_CHATS, MANAGE_PAYROLL, REVIEW_FEEDBACK, VIEW_ADMIN_PANEL } from './capabilities.js'

export interface CatalogEntry {
  module: string
  code: string
  label: string
  hint: string
  /** Gives company-wide data, money, accounts or control over other people's rights: confirm before turning on. */
  sensitive: boolean
  /** What else this permission switches on today, outside its own label. */
  also?: string
}

export const MODULE_ORDER = [
  'Nhân sự', 'Tài khoản', 'Nghỉ & Công', 'Lương', 'Yêu cầu', 'Đổi thưởng & Sao', 'Đánh giá', 'Tuyển dụng', 'Bảng tin', 'Tin nhắn', 'Tài liệu',
  'Việc (cũ)', 'Góp ý', 'Cá nhân', 'Quản trị',
]

const S = true
const N = false
const row = (module: string, code: string, label: string, hint: string, sensitive: boolean, also?: string): CatalogEntry =>
  also ? { module, code, label, hint, sensitive, also } : { module, code, label, hint, sensitive }

export const PERMISSION_CATALOG: CatalogEntry[] = [
  // Nhân sự
  row('Nhân sự', 'people_domain.view_employee', 'Xem hồ sơ nhân sự', 'Danh bạ và sơ đồ tổ chức trong phạm vi được thấy.', N),
  row('Nhân sự', 'people_domain.view_company_directory', 'Xem nhân sự Team mình lãnh đạo', 'Leader thấy người trong các Team mình lãnh đạo.', N),
  row('Nhân sự', 'people_domain.view_hr_detail', 'Xem chi tiết HR', 'CCCD, địa chỉ, ngày sinh… của mọi người.', S, 'Thấy toàn công ty ở Nhân sự; là admin Lịch và Tài liệu'),
  row('Nhân sự', 'people_domain.add_employee', 'Thêm nhân sự', 'Tạo hồ sơ nhân sự mới.', S),
  row('Nhân sự', 'people_domain.change_employee', 'Sửa hồ sơ nhân sự', 'Sửa mọi ô của hồ sơ.', S, 'Sửa mọi hồ sơ trong công ty, cả ngày nhận việc và mã nhân sự'),
  row('Nhân sự', 'people_domain.change_employment_status', 'Đổi trạng thái làm việc', 'Tạm nghỉ, nghỉ việc, đi làm lại.', S),
  row('Nhân sự', 'people_domain.promote_employee', 'Chuyển chính thức (Team mình)', 'Chuyển thử việc sang chính thức trong Team.', N),
  row('Nhân sự', 'people_domain.promote_any_employee', 'Chuyển chính thức (toàn công ty)', 'Chuyển thử việc sang chính thức ở mọi Team.', S),
  row('Nhân sự', 'people_domain.manage_membership', 'Xếp người vào Team', 'Đổi Team và Leader của nhân sự.', N),
  row('Nhân sự', 'people_domain.manage_organization', 'Quản lý Team', 'Tạo, đổi tên, lưu trữ Team.', S),
  row('Nhân sự', 'people_domain.import_export_employee', 'Nhập / xuất nhân sự', 'Tải CSV danh sách nhân sự.', S),
  row('Nhân sự', 'people_domain.view_people_audit', 'Xem nhật ký nhân sự', 'Ai sửa hồ sơ nào, lúc nào.', S),
  row('Nhân sự', HR_OPERATIONS, 'Nghiệp vụ HCNS', 'Theo dõi đơn nghỉ, mã chấm công, nhận báo chấm công.', S),
  row('Nhân sự', 'people_domain.view_attendance_code', 'Xem mã chấm công', 'Mã chấm công trong hồ sơ.', S),
  // Tài khoản
  row('Tài khoản', 'people_domain.provision_employee_account', 'Cấp tài khoản', 'Tạo tài khoản đăng nhập cho nhân sự.', S),
  row('Tài khoản', 'people_domain.manage_employee_account', 'Khóa / mở tài khoản', 'Khóa hoặc mở khóa đăng nhập.', S),
  row('Tài khoản', 'people_domain.reset_employee_password', 'Đặt lại mật khẩu', 'Đặt lại mật khẩu của nhân sự.', S),
  row('Tài khoản', 'people_domain.access_assetcontrol', 'Vào ASSETCONTROL', 'Mở được sản phẩm ASSETCONTROL.', S),
  row('Tài khoản', 'people_domain.access_kanban', 'Vào Trello', 'Thấy và mở được Trello (MREkanban). Mặc định Leader, CEO và Test.', N),
  // Nghỉ & Công
  row('Nghỉ & Công', 'leave_domain.submit_leave_request', 'Xin nghỉ', 'Gửi đơn xin nghỉ của mình.', N),
  row('Nghỉ & Công', 'leave_domain.view_own_leave_request', 'Xem đơn nghỉ của mình', 'Xem lịch sử đơn nghỉ của mình.', N),
  row('Nghỉ & Công', 'leave_domain.review_team_leave_request', 'Duyệt đơn nghỉ của Team', 'Duyệt đơn nghỉ trong Team mình lãnh đạo.', N),
  row('Nghỉ & Công', 'leave_domain.review_leader_leave_request', 'Duyệt đơn nghỉ của Leader', 'Duyệt đơn nghỉ của các Leader.', N),
  row('Nghỉ & Công', 'leave_domain.view_own_actual_attendance', 'Xem công của mình', 'Bảng công của chính mình.', N),
  row('Nghỉ & Công', 'leave_domain.view_team_actual_attendance', 'Xem công của Team', 'Bảng công người trong Team.', N),
  row('Nghỉ & Công', 'leave_domain.view_team_attendance_board', 'Xem bảng công Team', 'Bảng công đã công bố của Team.', N),
  row('Nghỉ & Công', 'leave_domain.view_company_attendance_board', 'Xem bảng công toàn công ty', 'Bảng công mọi Team.', S),
  row('Nghỉ & Công', 'leave_domain.publish_team_attendance_board', 'Công bố bảng công', 'Công bố bảng công tháng cho Team.', N),
  row('Nghỉ & Công', 'leave_domain.view_company_attendance', 'Xem chấm công toàn công ty', 'Số liệu chấm công mọi người.', S),
  row('Nghỉ & Công', 'leave_domain.adjust_company_attendance', 'Sửa chấm công', 'Sửa số liệu chấm công.', S),
  row('Nghỉ & Công', 'leave_domain.import_attendance', 'Nhập chấm công Excel', 'Nhập file Excel chấm công.', S),
  row('Nghỉ & Công', 'leave_domain.manage_company_days', 'Quản lý ngày nghỉ chung', 'Thêm, xóa ngày cả công ty nghỉ và cách tính công.', S),
  // Lương
  row('Lương', MANAGE_PAYROLL, 'Quản lý bảng lương', 'Xem, nhập và chốt lương của mọi người.', S),
  // Yêu cầu
  row('Yêu cầu', 'approval_domain.manage_approval_settings', 'Cài đặt Yêu cầu', 'Vị trí phê duyệt và loại yêu cầu.', S),
  // Đổi thưởng & Sao
  row('Đổi thưởng & Sao', 'rewards_domain.view_rewards', 'Xem Đổi thưởng & xếp hạng', 'Ví sao, quà, bảng xếp hạng.', N),
  row('Đổi thưởng & Sao', 'rewards_domain.recognize_scoped', 'Ghi nhận (Team mình)', 'Ghi nhận người trong Team mình.', N),
  row('Đổi thưởng & Sao', 'rewards_domain.recognize_company', 'Ghi nhận (toàn công ty)', 'Ghi nhận bất kỳ ai.', N),
  row('Đổi thưởng & Sao', 'rewards_domain.grant_stars_scoped', 'Thưởng sao (Team mình)', 'Thưởng sao cho người trong Team.', N),
  row('Đổi thưởng & Sao', 'rewards_domain.grant_stars_company', 'Thưởng sao (toàn công ty)', 'Thưởng sao cho bất kỳ ai.', S),
  row('Đổi thưởng & Sao', 'rewards_domain.manage_gift_catalog', 'Quản lý quà', 'Thêm, sửa quà đổi sao; cài đặt sao.', S),
  // Đánh giá
  row('Đánh giá', 'performance_domain.view_own_reviews', 'Xem đánh giá của mình', 'Kết quả đánh giá của chính mình.', N),
  row('Đánh giá', 'performance_domain.manage_team_reviews', 'Đánh giá Team', 'Chấm đánh giá cho người trong Team.', N),
  row('Đánh giá', 'performance_domain.view_company_reviews', 'Xem đánh giá toàn công ty', 'Kết quả đánh giá mọi người.', S),
  row('Đánh giá', 'performance_domain.reopen_reviews', 'Mở lại đánh giá', 'Mở lại kỳ đánh giá đã chốt.', S),
  // Tuyển dụng
  row('Tuyển dụng', 'recruitment_domain.create_hiring_request', 'Tạo yêu cầu tuyển', 'Gửi yêu cầu tuyển người.', N),
  row('Tuyển dụng', 'recruitment_domain.approve_hiring_request', 'Duyệt yêu cầu tuyển', 'Duyệt và đăng tin tuyển.', S),
  row('Tuyển dụng', 'recruitment_domain.view_scoped_recruitment', 'Xem tuyển dụng Team mình', 'CV và quy trình của Team mình.', N),
  row('Tuyển dụng', 'recruitment_domain.view_company_recruitment', 'Xem tuyển dụng toàn công ty', 'CV và quy trình mọi Team.', S),
  row('Tuyển dụng', 'recruitment_domain.manage_candidates', 'Quản lý ứng viên', 'Chuyển bước, ghi chú ứng viên.', N),
  row('Tuyển dụng', 'recruitment_domain.convert_candidate', 'Nhận ứng viên vào làm', 'Tạo hồ sơ nhân sự từ ứng viên.', S),
  // Tin nhắn
  row('Tin nhắn', MANAGE_JOINED_CHATS, 'Toàn quyền trong nhóm đang tham gia', 'Đổi tên, ảnh, giao diện nhóm Toàn công ty; quản lý nhóm tự lập mình đang ở. Không đọc được nhóm mình không ở.', S),
  // Bảng tin
  row('Bảng tin', 'feed_domain.view_post', 'Xem bài', 'Đọc Bảng tin.', N),
  row('Bảng tin', 'feed_domain.add_post', 'Đăng bài', 'Đăng bài lên Bảng tin.', N),
  row('Bảng tin', 'feed_domain.add_comment', 'Bình luận', 'Bình luận bài viết.', N),
  row('Bảng tin', 'feed_domain.add_postreaction', 'Thả cảm xúc', 'Thả cảm xúc bài viết.', N),
  row('Bảng tin', 'feed_domain.share_post', 'Chia sẻ bài', 'Chia sẻ lại bài viết.', N),
  row('Bảng tin', 'feed_domain.moderate_post', 'Kiểm duyệt bài', 'Ẩn, xóa, ghim bài của người khác.', N),
  row('Bảng tin', 'feed_domain.publish_official_post', 'Đăng thông báo chính thức', 'Bài gắn nhãn Chính thức.', N),
  // Tài liệu
  row('Tài liệu', 'documents_domain.view_documents', 'Xem tài liệu', 'Tài liệu dành cho mình.', N),
  row('Tài liệu', 'documents_domain.upload_documents', 'Tải tài liệu lên', 'Tải tài liệu lên kho.', N),
  row('Tài liệu', 'documents_domain.view_company_documents', 'Xem tài liệu toàn công ty', 'Mọi tài liệu trong kho.', S),
  row('Tài liệu', 'documents_domain.view_hr_confidential_documents', 'Xem tài liệu mật HR', 'Tài liệu HR bảo mật.', S),
  row('Tài liệu', 'documents_domain.manage_all_documents', 'Quản lý mọi tài liệu', 'Sửa, xóa tài liệu của mọi người.', S),
  // Việc (cũ): màn "Giao việc & Tiến độ" đã bỏ (ADR-0152), quyền còn trong nhóm.
  row('Việc (cũ)', 'task_domain.view_task', 'Xem việc', 'Việc được giao.', N),
  row('Việc (cũ)', 'task_domain.add_task', 'Tạo việc', 'Giao việc mới.', N),
  row('Việc (cũ)', 'task_domain.accept_task', 'Nghiệm thu việc', 'Nhận hoặc trả lại việc.', N),
  row('Việc (cũ)', 'task_domain.view_team_tasks', 'Xem việc Team', 'Việc của Team mình lãnh đạo.', N),
  row('Việc (cũ)', 'task_domain.view_company_tasks', 'Xem việc toàn công ty', 'Việc của mọi Team.', N),
  row('Việc (cũ)', 'task_domain.manage_goals', 'Quản lý mục tiêu Team', 'Mục tiêu của Team mình.', N),
  row('Việc (cũ)', 'task_domain.manage_company_goals', 'Quản lý mục tiêu công ty', 'Mục tiêu công ty và mọi Team.', N),
  row('Việc (cũ)', 'task_domain.manage_recurrences', 'Việc lặp lại', 'Tạo chuỗi việc lặp lại.', N),
  // Góp ý
  row('Góp ý', REVIEW_FEEDBACK, 'Duyệt góp ý', 'Duyệt, từ chối, nghiệm thu và mở lại góp ý, báo lỗi về web. Mặc định CEO.', N),
  row('Góp ý', HANDLE_FEEDBACK, 'Xử lý góp ý', 'Chuyển góp ý sang Đang làm, Báo xong chờ nghiệm thu.', N),
  // Cá nhân
  row('Cá nhân', 'people_domain.change_own_profile', 'Sửa hồ sơ của mình', 'Họ tên, ngày sinh, địa chỉ.', N),
  row('Cá nhân', 'people_domain.change_own_password', 'Đổi mật khẩu của mình', 'Đổi mật khẩu đăng nhập.', N),
  row('Cá nhân', 'preferences_domain.manage_own_preferences', 'Cài đặt thông báo', 'Chọn thông báo nhận.', N),
  // Quản trị
  row('Quản trị', VIEW_ADMIN_PANEL, 'Xem trang quản trị', 'Mở trang Quản trị hệ thống.', S),
  row('Quản trị', MANAGE_ACCESS, 'Quản lý phân quyền', 'Sửa ma trận và kiêm nhiệm.', S, 'Vào sửa chính ma trận này'),
  row('Quản trị', ASSIGN_SENSITIVE_ROLE, 'Đưa người vào vai trò nhạy cảm', 'Đổi chức danh/cấp bậc làm người đó có thêm quyền nhạy cảm.', S),
]

/** Still in the groups, but no code checks them (User 18/12/2026): not shown, because switching them changed nothing.
 * The catalog test fails if a module starts using one again; move it back to a row then. */
export const NO_EFFECT_CODES: ReadonlySet<string> = new Set([
  'people_domain.view_team', 'people_domain.add_team', 'people_domain.change_team',
  'rewards_domain.moderate_recognition', 'task_domain.update_task_progress',
])

const BY_CODE = new Map(PERMISSION_CATALOG.map(e => [e.code, e]))

export function catalogByCode(code: string): CatalogEntry | undefined {
  return BY_CODE.get(code)
}

/** Cells the matrix never lets anyone turn off: the CEO column keeps admin access, so the company cannot lock itself out. */
export const LOCKED_CELLS: { role_key: string; code: string }[] = [
  { role_key: 'rank:ceo', code: MANAGE_ACCESS },
  { role_key: 'rank:ceo', code: VIEW_ADMIN_PANEL },
]
