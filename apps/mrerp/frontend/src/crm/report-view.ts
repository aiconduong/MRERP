import { createContext } from 'react'
import type { MouseEvent } from 'react'

// User 02/12/2026 (mockup output/mockups/ui-v2.html): Báo cáo chi phí has a Cũ / Mới switch. "Cũ" is the table with
// one column per day; "Mới" is the overview (one row per person, weeks, a daily chart). Person tabs left the tab bar:
// a person's name in the table opens that person's screen.
export type ReportViewMode = 'old' | 'new'
export type ReportViewValue = {
  view: ReportViewMode
  /** People whose own screen can be opened from a name (the Ads people of the Team and tabs added by hand). */
  openable: Set<string>
  href: (id: string) => string
  open: (event: MouseEvent<HTMLAnchorElement>, id: string) => void
}
// Outside the report workspace (market view, other screens) the ledger stays as it was.
export const ReportView = createContext<ReportViewValue>({ view: 'old', openable: new Set(), href: () => '#', open: () => {} })

const KEY = 'crm-report-view'
// A per-viewer convenience only; the page works the same when storage is blocked.
export function storedView(): ReportViewMode { try { return window.localStorage.getItem(KEY) === 'old' ? 'old' : 'new' } catch { return 'new' } }
export function storeView(view: ReportViewMode) { try { window.localStorage.setItem(KEY, view) } catch { /* keep the choice for this page only */ } }
