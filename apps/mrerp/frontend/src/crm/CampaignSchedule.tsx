import { useEffect, useState } from 'react'
import { request } from '../api'

type Schedule = { mode: "daily" | "interval" | "selective"; last_success_at?: string | null; last_fetched_at?: string | null; error_code?: string; enabled: boolean; time: string; state: string; version: number; next_run_at: string | null; last_run_at: string | null }
const labels: Record<string,string> = { disabled: 'Đã tắt', scheduled: 'Đã hẹn lịch', collecting: 'Đang lấy', ready: 'Chờ công bố', complete: 'Hoàn tất', partial: 'Còn tài khoản chưa cập nhật', waiting: 'Chờ đợt hiện tại', paused: 'Đã tạm dừng', blocked: 'Nguồn bị chặn', error: 'Chưa chạy được — kiểm tra quyền/kết nối', cancelled: 'Đã kết thúc', expired: 'Đợt hết hạn' }
const date = (value: string | null) => value ? new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—'

export function CampaignSchedule({ team }: { team: string }) {
  const [saved, setSaved] = useState<Schedule | null>(null)
  const [enabled, setEnabled] = useState(false), [time, setTime] = useState('02:00')
  const [mode, setMode] = useState<'daily' | 'interval' | 'selective'>('interval')
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  useEffect(() => {
    let active = true
    setSaved(null); setError(''); setMessage('')
    if (team) request<Schedule>(`/api/v1/crm/campaigns/schedule/?team=${encodeURIComponent(team)}&compact=1`).then(data => {
      if (active) { setSaved(data); setEnabled(data.enabled); setTime(data.time); setMode(data.mode || 'daily') }
    }).catch(e => { if (active) setError(e instanceof Error ? e.message : 'Không tải được lịch') })
    return () => { active = false }
  }, [team])
  async function save() {
    if (!saved || busy) return
    setBusy(true); setError(''); setMessage('')
    try {
      const data = await request<Schedule>('/api/v1/crm/campaigns/schedule/', { method: 'POST', body: JSON.stringify({ team, enabled, time, mode, version: saved.version }) })
      setSaved(data); setMessage('Đã lưu lịch')
    } catch (e) { setError(e instanceof Error ? e.message : 'Không lưu được lịch') }
    finally { setBusy(false) }
  }
  return <section className="report-refresh-panel" aria-label="Lịch lấy dữ liệu tự động">
    <h3>Lịch lấy dữ liệu tự động</h3>
    {!team ? <p>Chọn Team để cấu hình lịch.</p> : <>
      {saved && <>
        <div className="report-tools-bar">
          <label><input type="checkbox" checked={enabled} disabled={busy} onChange={e => setEnabled(e.target.checked)}/> Bật lịch</label>
          <label>Chu kỳ<select value={mode} disabled={busy} onChange={e => setMode(e.target.value as typeof mode)}><option value="selective">03 · 07:30 · 08 · 09 · 10 · 11 · 13:30 · 14 · 15 · 16 · 17 · 20 · 23:50</option><option value="interval">Mỗi 30 phút</option><option value="daily">Hằng ngày</option></select></label>
          {mode === 'daily' && <label>Giờ Việt Nam <input type="time" value={time} disabled={busy} onChange={e => setTime(e.target.value)} required/></label>}
          <button className="crm-primary" disabled={busy || !time} onClick={save}>{busy ? 'Đang lưu…' : 'Lưu lịch'}</button>
        </div>
        <p>{mode === 'selective' ? 'Chọn lọc nguồn · 5 mốc giờ Việt Nam' : mode === 'interval' ? 'Hôm nay + hôm qua · Tự lấy bù ngày thiếu' : 'Từ đầu tháng đến hết hôm qua'}</p>
        <p>{labels[saved.state] || saved.state} · Lần tới: {date(saved.next_run_at)} · Lần bắt đầu gần nhất: {date(saved.last_run_at)}</p>
        <p>Lấy thành công: {date(saved.last_fetched_at || null)} · Công bố: {date(saved.last_success_at || null)}</p>
        <small>Máy chủ/Docker cần chạy. Nếu bỏ lỡ lịch, hệ thống lấy bù một đợt khi hoạt động lại.</small>
      </>}
      {!saved && !error && <p role="status">Đang đọc lịch…</p>}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </>}
  </section>
}
