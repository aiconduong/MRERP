import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import type { MatrixData, MatrixRole, PermissionGrant } from '../types'
import { Button, EmptyState, Notice, SearchField, Skeleton, surface } from '../ui/kit'
import { cx } from '../ui/tw'
import { MembersDrawer } from './PermissionMatrix'

export function PermissionByRight({ canEdit, ownId }: { canEdit: boolean; ownId: string }) {
  const [matrix, setMatrix] = useState<MatrixData | null>(null)
  const [grants, setGrants] = useState<PermissionGrant[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [drawer, setDrawer] = useState<MatrixRole | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const [m, g] = await Promise.all([api.adminMatrix(), api.adminGrants('active')])
      setMatrix(m); setGrants(g)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không tải được danh sách quyền.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const rolesByCode = useMemo(() => {
    const map = new Map<string, MatrixRole[]>()
    for (const r of matrix?.roles ?? []) {
      for (const c of r.cells) {
        const list = map.get(c) ?? []
        list.push(r)
        map.set(c, list)
      }
    }
    return map
  }, [matrix])

  const grantsByCode = useMemo(() => {
    const map = new Map<string, PermissionGrant[]>()
    for (const g of grants) {
      const list = map.get(g.code) ?? []
      list.push(g)
      map.set(g.code, list)
    }
    return map
  }, [grants])

  const grouped = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('vi')
    const rows = (matrix?.rows ?? []).filter((r) => !q || `${r.label} ${r.hint} ${r.code} ${r.module}`.toLocaleLowerCase('vi').includes(q))
    return (matrix?.modules ?? []).map((module) => ({ module, rows: rows.filter((r) => r.module === module) })).filter((m) => m.rows.length)
  }, [matrix, query])

  if (loading && !matrix) return <Skeleton className="h-96 rounded-card!"/>
  if (error && !matrix) return <Notice tone="danger"><div className="flex flex-wrap items-center justify-between gap-2"><span>{error}</span><Button size="xs" variant="secondary" onClick={() => void load()}>Thử lại</Button></div></Notice>
  if (!matrix?.adopted) return <Notice tone="info">Ma trận chưa bật. Quyền vẫn theo nhóm cũ cho tới khi chạy lệnh chuyển.</Notice>

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchField wrapperClassName="w-full max-w-[320px]" placeholder="Tìm quyền…" aria-label="Tìm quyền" value={query} onChange={(e) => setQuery(e.target.value)}/>
        <span className="ml-auto text-xs text-ink-2">{matrix.rows.length} quyền</span>
      </div>
      {error && <Notice tone="danger" onClose={() => setError('')}>{error}</Notice>}
      {grouped.length === 0 ? (
        <div className={surface}><EmptyState title="Không có quyền nào khớp."/></div>
      ) : (
        <div className="grid gap-4">
          {grouped.map(({ module, rows }) => (
            <section key={module} className={cx(surface, 'overflow-hidden')}>
              <h3 className="m-0 border-b border-line bg-surface-2 px-4 py-2.5 text-xs font-semibold tracking-wider text-ink-2 uppercase">{module} ({rows.length})</h3>
              <div className="divide-y divide-line">
                {rows.map((row) => {
                  const roleList = rolesByCode.get(row.code) ?? []
                  const grantList = grantsByCode.get(row.code) ?? []
                  return (
                    <div key={row.code} className="grid gap-2 px-4 py-3">
                      <div className="grid gap-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-ink">
                          {row.sensitive && <span className="text-warning" title="Quyền nhạy cảm" aria-label="Quyền nhạy cảm">⚠</span>}
                          <span>{row.label}</span>
                        </div>
                        <p className="m-0 text-xs text-ink-2">{row.hint}</p>
                        {row.also && <p className="m-0 text-[11px] text-ink-3">Kèm theo: {row.also}</p>}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-medium text-ink-3">Vai trò:</span>
                        {roleList.length === 0 ? <span className="text-ink-3">Chưa vai trò nào có</span> : roleList.map((r) => (
                          <button
                            key={r.key}
                            type="button"
                            onClick={() => setDrawer(r)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-line-2 bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-ink hover:border-primary hover:text-primary"
                          >
                            {r.label} <span className="text-ink-3 tabular-nums">({r.members})</span>
                          </button>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-medium text-ink-3">Cấp riêng:</span>
                        {grantList.length === 0 ? <span className="text-ink-3">Chưa có</span> : grantList.map((g) => (
                          <span key={g.uuid} className="inline-flex items-center gap-1 rounded-full bg-primary-transparent px-2.5 py-0.5 text-xs font-medium text-primary">
                            {g.employee.display_name || g.employee.employee_code}
                          </span>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      )}
      {drawer && <MembersDrawer role={drawer} canEdit={canEdit && drawer.kind !== 'rank'} ownId={ownId} onClose={() => setDrawer(null)} onChanged={load}/>}
    </div>
  )
}
