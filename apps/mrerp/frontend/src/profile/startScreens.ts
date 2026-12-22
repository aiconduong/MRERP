/** ADR-0181: screens a person can open the app on; the server accepts the same list (preferences_domain/views.ts). */
export const startScreens = [
  ['feed', 'Bảng tin'], ['clock', 'Chấm công'], ['taskboard', 'Quản lý Task'], ['calendar', 'Lịch'], ['reports', 'Báo cáo'],
  ['notes', 'Ghi chú'], ['requests', 'Yêu cầu'], ['leave', 'Nghỉ & Công'], ['people', 'Nhân sự'], ['documents', 'Tài liệu'],
] as const
export type StartScreen = typeof startScreens[number][0]
/** An unknown or missing value opens Bảng tin. */
export const startScreenOf = (value?: string | null): StartScreen => startScreens.find(([key]) => key === value)?.[0] ?? 'feed'
