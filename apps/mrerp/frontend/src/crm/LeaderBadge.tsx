import './leader-badge.css'

/**
 * User 04/12/2026: "làm tất cả leader có icon LEADER … các leader xuất hiện trong bảng báo cáo chi phí đều có icon".
 * A Leader is the person ERP ranks Leader (ERP's Team leadership and rank agree for every Team on 04/12/2026); CRM
 * only reads it, so the badge follows ERP when a Leader changes.
 * Crown icon: Lucide "crown" (lucide-static 1.87.0), ISC License, Copyright (c) 2026 Lucide Icons and Contributors —
 * https://lucide.dev/icons/crown
 */
export function LeaderBadge() {
  return <span className="leader-badge" title="Leader của Team">
    <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z" />
      <path d="M5 21h14" fill="none" />
    </svg>
    LEADER
  </span>
}
