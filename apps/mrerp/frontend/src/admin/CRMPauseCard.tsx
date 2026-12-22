import { useEffect, useState } from 'react'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { crmPause, setCRMPause, type CRMPause } from '../crm/pause'
import { Badge, Button, Card, Notice, toast } from '../ui/kit'

/** ADR-0166: one button that closes CRM to everybody but CEO and Admin, and opens it again. */
export function CRMPauseCard({ canEdit }: { canEdit: boolean }) {
  const [state, setState] = useState<CRMPause | null>(null), [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  // An older backend without the switch leaves the card out.
  useEffect(() => { crmPause().then(setState).catch(() => setState(null)) }, [])
  if (!state) return null
  async function save(paused: boolean) {
    setBusy(true); setError('')
    try { setState(await setCRMPause(paused)); toast(paused ? 'Đã tạm dừng CRM' : 'Đã mở lại CRM') }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không đổi được trạng thái CRM.') }
    finally { setBusy(false); setAsking(false) }
  }
  const when = state.changed_at && `${state.paused ? 'Tạm dừng' : 'Mở lại'}: ${state.changed_by} · ${new Date(state.changed_at).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}`
  return <Card title={<span className="inline-flex items-center gap-2">CRM <Badge tone={state.paused ? 'danger' : 'success'}>{state.paused ? 'Đang tạm dừng' : 'Đang mở'}</Badge></span>}
    description={when || 'Khi tạm dừng, chỉ CEO và Admin vào được.'}
    actions={canEdit && (state.paused
      ? <Button variant="primary" busy={busy} onClick={() => save(false)}>Mở lại CRM</Button>
      : <Button variant="danger" icon="lock" busy={busy} onClick={() => setAsking(true)}>Tạm dừng CRM</Button>)}
    flush>
    {error && <div className="p-4"><Notice tone="danger">{error}</Notice></div>}
    {asking && <ConfirmDialog title="Tạm dừng CRM?" message="Mọi nhân sự trừ CEO và Admin sẽ không vào được CRM cho tới khi mở lại. Đơn hàng và chi phí vẫn tải về như thường." confirmLabel="Tạm dừng" busyLabel="Đang tạm dừng…" icon="shield" busy={busy} onConfirm={() => save(true)} onCancel={() => setAsking(false)}/>}
  </Card>
}
