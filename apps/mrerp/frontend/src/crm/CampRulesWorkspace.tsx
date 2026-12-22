// ADR-0167: Kế toán and the admin reach only the naming rules of Cấu hình kết nối. The API keys and accounts of that
// screen stay closed to them; the server refuses those endpoints.
import { useState } from 'react'
import type { CRMContext } from './crm-api'
import { CampRules } from './CampRules'
import { crmTeamOptions } from './team-selection'
import { EmptyState, surface } from '../ui/kit'
import { cx } from '../ui/tw'
import { kitRoot } from './ops-ui'

export const onlyCampRules = (context: CRMContext) => !!context.camp_rule_teams?.length && (context.can_open_connections === false || !context.teams.length)

export function CampRulesWorkspace({ context }: { context: CRMContext }) {
  const teams = crmTeamOptions(context.camp_rule_teams ?? [])
  const [team, setTeam] = useState(() => { const asked = new URLSearchParams(location.search).get('team') ?? context.default_team_uuid; return (teams.find(t => t.uuid === asked) ?? teams[0])?.uuid ?? '' })
  const choose = (id: string) => { const q = new URLSearchParams(location.search); q.set('team', id); window.history.replaceState(null, '', `${location.pathname}?${q}`); setTeam(id) }
  const current = teams.find(t => t.uuid === team)
  return <section {...kitRoot} className="tw grid min-w-0 grid-cols-[220px_minmax(0,1fr)] items-start gap-4 max-lg:grid-cols-1">
    <nav className={cx('sticky top-4 grid max-h-[calc(100dvh-120px)] gap-0.5 overflow-y-auto p-1.5 max-lg:static max-lg:flex max-lg:overflow-x-auto', surface)} aria-label="Chọn Team">
      {teams.map(t => <button key={t.uuid} type="button" aria-current={t.uuid === team} onClick={() => choose(t.uuid)} className="shrink-0 cursor-pointer truncate rounded-lg px-2.5 py-2 text-left text-[13px] font-semibold text-ink transition-colors hover:bg-surface-2 focus-visible:shadow-ring focus-visible:outline-none aria-[current=true]:bg-primary-transparent aria-[current=true]:ring-1 aria-[current=true]:ring-primary/30">{t.name}</button>)}
    </nav>
    <div className="grid min-w-0 gap-4">{current ? <><h1 className="text-[20px] leading-tight font-semibold tracking-[-0.01em] text-ink">{current.name} · Tên camp</h1><CampRules key={team} team={team} name={current.name}/></> : <EmptyState title="Chưa có Team"/>}</div>
  </section>
}
