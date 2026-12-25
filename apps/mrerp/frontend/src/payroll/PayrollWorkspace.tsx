import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Combobox } from '../ui/combobox'
import { Button, EmptyState, Notice, PageHeader, SearchField, Select, Skeleton, StatCard, surface, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { PayrollEditModal } from './PayrollEditModal'
import {
  type EntryPatch,
  type PaymentMethod,
  type PayrollMonthResponse,
  type PayrollRow,
  currentVnMonth,
  fmtDate,
  fmtMoney,
  paySchedule,
  payrollApi,
  previousVnMonth,
  rowWarnings,
} from './api'
import { exportPayrollExcel } from './payrollExcel'

type InlineField = 'kpi_win' | 'kpi_ads' | 'bonus_holiday' | 'bonus_week_month' | 'bonus_quarter' | 'paid'

function MoneyCell({
  value,
  disabled,
  label,
  onSave,
}: {
  value: number
  disabled: boolean
  label: string
  onSave: (next: number) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const cancelledRef = useRef(false)

  const commit = async () => {
    setEditing(false)
    if (cancelledRef.current) {
      cancelledRef.current = false
      return
    }
    const digits = draft.replace(/[^\d]/g, '')
    const next = digits ? Number(digits) : 0
    if (next === value) return
    setSaving(true)
    try {
      await onSave(next)
    } catch {
      setDraft(String(value))
    } finally {
      setSaving(false)
    }
  }

  if (disabled) {
    return <span className="tabular-nums text-ink">{fmtMoney(value)}</span>
  }

  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label={label}
      disabled={saving}
      value={editing ? draft : fmtMoney(value)}
      onFocus={() => {
        cancelledRef.current = false
        setDraft(value === 0 ? '' : String(value))
        setEditing(true)
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        } else if (e.key === 'Escape') {
          cancelledRef.current = true
          setEditing(false)
          e.currentTarget.blur()
        }
      }}
      className="h-7! w-[104px] rounded! border border-transparent! bg-transparent! px-1.5! text-right text-[13px]! font-normal text-ink tabular-nums outline-none! hover:border-line-2! focus:border-primary! focus:bg-surface!"
    />
  )
}

function OverrideCell({ value, auto, format }: { value: number; auto: number; format?: (v: number) => string }) {
  const overridden = value !== auto
  return (
    <span className="inline-flex items-center justify-end gap-1 tabular-nums" title={overridden ? 'HCNS sửa tay' : undefined}>
      {overridden && <span className="size-1.5 rounded-full bg-warning" aria-label="HCNS sửa tay"/>}
      {format ? format(value) : value}
    </span>
  )
}

function fmtDateTime(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' })
}

const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  transfer: 'Chuyển khoản',
  cash: 'Tiền mặt',
}

function PaymentMethodCell({
  value,
  locked,
  name,
  onSave,
}: {
  value: PaymentMethod
  locked: boolean
  name: string
  onSave: (next: PaymentMethod) => Promise<void>
}) {
  const [saving, setSaving] = useState(false)

  if (locked) {
    return <span>{PAYMENT_LABEL[value] ?? PAYMENT_LABEL.transfer}</span>
  }

  return (
    <Select
      aria-label={`Hình thức ${name}`}
      disabled={saving}
      value={value}
      onChange={async (e) => {
        const next = e.target.value as PaymentMethod
        if (next === value) return
        setSaving(true)
        try {
          await onSave(next)
        } finally {
          setSaving(false)
        }
      }}
      className="h-7! w-auto! min-w-[118px] rounded! border border-transparent! bg-transparent! px-1.5! py-0! text-[13px]! font-normal text-ink outline-none! hover:border-line-2! focus:border-primary! focus:bg-surface! disabled:opacity-60"
    >
      <option value="transfer">Chuyển khoản</option>
      <option value="cash">Tiền mặt</option>
    </Select>
  )
}

const NO_TEAM = '__none__'

export function PayrollWorkspace() {
  const [month, setMonth] = useState(previousVnMonth)
  const [market, setMarket] = useState('')
  const [team, setTeam] = useState('')
  const [search, setSearch] = useState('')
  const [data, setData] = useState<PayrollMonthResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editingRow, setEditingRow] = useState<PayrollRow | null>(null)
  const [confirmMode, setConfirmMode] = useState<'lock' | 'unlock' | null>(null)
  const [locking, setLocking] = useState(false)
  const [narrow, setNarrow] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 700px)').matches,
  )
  const reqIdRef = useRef(0)

  useEffect(() => {
    const mql = window.matchMedia('(max-width: 700px)')
    const onChange = () => setNarrow(mql.matches)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [])

  const loadMonth = useCallback(async (targetMonth: string) => {
    const id = ++reqIdRef.current
    const ctrl = new AbortController()
    setLoading(true)
    setError('')
    try {
      const res = await payrollApi.month(targetMonth, ctrl.signal)
      if (id === reqIdRef.current) setData(res)
    } catch (err) {
      if (ctrl.signal.aborted || id !== reqIdRef.current) return
      setError(err instanceof Error ? err.message : 'Không tải được bảng lương.')
    } finally {
      if (id === reqIdRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const ctrl = new AbortController()
    const id = ++reqIdRef.current
    setLoading(true)
    setError('')
    payrollApi.month(month, ctrl.signal)
      .then((res) => { if (id === reqIdRef.current) setData(res) })
      .catch((err) => {
        if (!ctrl.signal.aborted && id === reqIdRef.current) {
          setError(err instanceof Error ? err.message : 'Không tải được bảng lương.')
        }
      })
      .finally(() => { if (id === reqIdRef.current) setLoading(false) })
    return () => ctrl.abort()
  }, [month])

  const current = data?.month === month ? data : null

  const markets = useMemo(
    () => [...new Set((current?.rows ?? []).map((r) => r.market).filter(Boolean))].sort(),
    [current?.rows],
  )

  const { teams, hasNoTeam } = useMemo(() => {
    const base = (current?.rows ?? []).filter((r) => !market || r.market === market)
    const set = new Set<string>()
    let none = false
    for (const r of base) {
      if (r.department) set.add(r.department)
      else none = true
    }
    return { teams: [...set].sort((a, b) => a.localeCompare(b, 'vi')), hasNoTeam: none }
  }, [current?.rows, market])

  const effectiveTeam = team === '' || (team === NO_TEAM ? hasNoTeam : teams.includes(team)) ? team : ''

  const filteredRows = useMemo(() => {
    const rows = current?.rows ?? []
    const q = search.trim().toLowerCase()
    return rows.filter((r) => {
      if (market && r.market !== market) return false
      if (effectiveTeam === NO_TEAM && r.department !== '') return false
      if (effectiveTeam && effectiveTeam !== NO_TEAM && r.department !== effectiveTeam) return false
      if (q && !r.code.toLowerCase().includes(q) && !r.name.toLowerCase().includes(q)) return false
      return true
    })
  }, [current?.rows, market, effectiveTeam, search])

  const stats = useMemo(() => {
    let net = 0, paid = 0, due = 0
    for (const r of filteredRows) {
      net += r.net
      paid += r.paid
      due += r.due
    }
    return { net, paid, due, count: filteredRows.length }
  }, [filteredRows])

  const colSum = useMemo(() => {
    const keys = [
      'days_official', 'days_probation', 'days_t3', 'late_count',
      'base_salary', 'byDays', 'trial', 'first3', 'responsibility_allowance', 'other_allowance',
      'kpi_win', 'kpi_ads', 'add_other', 'bonus_holiday', 'bonus_week_month', 'bonus_quarter',
      'bhxh', 'late_fine', 'minus_other', 'net', 'paid', 'due', 'company_transfer', 'cash', 'bank',
    ] as const
    const out: Record<string, number> = {}
    for (const k of keys) out[k] = 0
    for (const r of filteredRows) {
      for (const k of keys) out[k] += Number(r[k] ?? 0)
    }
    return out
  }, [filteredRows])

  const replaceRow = (updated: PayrollRow) => {
    setData((prev) => prev ? { ...prev, rows: prev.rows.map((r) => (r.employee_uuid === updated.employee_uuid ? updated : r)) } : prev)
  }

  const saveInline = async (row: PayrollRow, field: InlineField, next: number) => {
    try {
      const updated = await payrollApi.patchEntry(row.employee_uuid, month, { [field]: next } as EntryPatch)
      replaceRow(updated)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Không lưu được thay đổi.', 'danger')
      throw err
    }
  }

  const savePaymentMethod = async (row: PayrollRow, payment_method: PaymentMethod) => {
    try {
      await payrollApi.patchProfile(row.employee_uuid, { payment_method })
      await loadMonth(month)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Không lưu được thay đổi.', 'danger')
    }
  }

  const runLockToggle = async () => {
    if (!confirmMode || locking) return
    setLocking(true)
    try {
      if (confirmMode === 'lock') {
        const res = await payrollApi.lock(month)
        setData(res)
        toast('Đã chốt bảng lương')
      } else {
        await payrollApi.unlock(month)
        await loadMonth(month)
        toast('Đã mở chốt bảng lương')
      }
      setConfirmMode(null)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Thao tác thất bại.', 'danger')
    } finally {
      setLocking(false)
    }
  }

  const notFinishedMonth = month >= currentVnMonth()
  const tgCls = 'sticky top-0 z-[2] h-7 border-b border-r border-white/20 bg-primary px-2.5 text-center text-[11px] font-semibold tracking-wide whitespace-nowrap text-white! uppercase'
  const thCls = 'sticky top-7 z-[2] border-b border-r border-line bg-surface-2 px-2.5 py-2 text-center text-xs font-semibold whitespace-nowrap text-ink'
  const tdBase = 'border-b border-r border-line px-2.5 py-1.5 text-[13px] whitespace-nowrap text-ink'
  const tdErp = cx(tdBase, 'bg-[color-mix(in_srgb,var(--color-info)_8%,var(--color-surface))]')
  const tdErpNum = cx(tdErp, 'text-right tabular-nums')
  const tdInput = cx(tdBase, 'bg-surface')
  const tdInputNum = cx(tdInput, 'text-right tabular-nums')
  const tdCalc = cx(tdBase, 'bg-surface-2')
  const tdCalcNum = cx(tdCalc, 'text-right tabular-nums')
  const tfCls = 'sticky bottom-0 z-[2] border-t-2 border-r border-line bg-surface-2 px-2.5 py-2 text-right text-[13px] font-semibold whitespace-nowrap text-ink tabular-nums'

  return (
    <div className="tw grid min-w-0 gap-4">
      <PageHeader
        title="Bảng lương"
        description={
          current?.locked
            ? `Đã chốt ${fmtDateTime(current.locked_at)}`
            : current
              ? 'Đang soạn, nhân viên chưa thấy'
              : 'Đang tải…'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="month"
              aria-label="Tháng"
              value={month}
              onChange={(e) => {
                if (!e.target.value) return
                setEditingRow(null)
                setConfirmMode(null)
                setMonth(e.target.value)
              }}
              className="h-9! rounded-ctl! border border-line-2! bg-surface px-3 text-sm text-ink outline-none! focus:border-primary!"
            />
            <Select aria-label="Thị trường" value={market} onChange={(e) => setMarket(e.target.value)}>
              <option value="">Mọi thị trường</option>
              {markets.map((m) => <option key={m} value={m}>{m}</option>)}
            </Select>
            <Combobox
              aria-label="Team"
              placeholder="Mọi Team"
              display={effectiveTeam === NO_TEAM ? 'Chưa có Team' : effectiveTeam}
              wrapperClassName="w-44 max-sm:w-full"
              value={effectiveTeam || 'all'}
              groups={[{
                label: 'Team',
                options: [
                  { value: 'all', label: 'Mọi Team' },
                  ...teams.map((t) => ({ value: t, label: t })),
                  ...(hasNoTeam ? [{ value: NO_TEAM, label: 'Chưa có Team' }] : []),
                ],
              }]}
              onValueChange={(val) => setTeam(val === 'all' || !val ? '' : val)}
            />
            <SearchField
              aria-label="Tìm mã hoặc tên"
              placeholder="Tìm mã hoặc tên…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              wrapperClassName="w-44 sm:w-52"
            />
            <Button size="md" variant="secondary" icon="download" disabled={!current || !filteredRows.length} onClick={() => exportPayrollExcel(month, filteredRows)}>
              Xuất Excel
            </Button>
            {current && (
              current.locked ? (
                <Button size="md" variant="secondary" icon="lock" onClick={() => setConfirmMode('unlock')}>
                  Mở chốt
                </Button>
              ) : (
                <Button size="md" variant="primary" icon="check" onClick={() => setConfirmMode('lock')}>
                  Chốt bảng lương
                </Button>
              )
            )}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon="coins" label="Tổng quỹ lương" value={fmtMoney(stats.net)} tone="primary" loading={loading && !current}/>
        <StatCard icon="check" label="Đã trả" value={fmtMoney(stats.paid)} tone="success" loading={loading && !current}/>
        <StatCard icon="receipt" label="Còn lại cần thanh toán" value={fmtMoney(stats.due)} tone="warning" loading={loading && !current}/>
        <StatCard icon="people" label="Số nhân sự" value={stats.count} tone="neutral" loading={loading && !current}/>
      </div>

      {error ? (
        <Notice tone="danger">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button size="xs" variant="secondary" onClick={() => void loadMonth(month)}>Thử lại</Button>
          </div>
        </Notice>
      ) : loading && !current ? (
        <div className={cx(surface, 'grid gap-3 p-4')}>
          <Skeleton className="h-8 w-full"/>
          <Skeleton className="h-64 w-full"/>
        </div>
      ) : filteredRows.length === 0 ? (
        <div className={surface}>
          <EmptyState icon="coins" title="Không có dữ liệu bảng lương" description="Thử đổi tháng, thị trường hoặc từ khóa tìm kiếm."/>
        </div>
      ) : (
        <div className="grid min-w-0 gap-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-2">
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block size-3 shrink-0 rounded-[3px] border border-line-2 bg-[color-mix(in_srgb,var(--color-info)_8%,var(--color-surface))]" aria-hidden="true"/>
              Lấy từ ERP (hồ sơ, bảng công)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block size-3 shrink-0 rounded-[3px] border border-line-2 bg-surface" aria-hidden="true"/>
              Nhân sự điền tay (gõ trong ô, hoặc bấm vào tên)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i className="inline-block size-3 shrink-0 rounded-[3px] border border-line-2 bg-surface-2" aria-hidden="true"/>
              Hệ thống tự tính
            </span>
          </div>
          <div className={cx(surface, 'min-w-0 overflow-hidden')}>
            <div className="max-h-[68vh] overflow-auto">
              <table className="w-max min-w-full border-separate border-spacing-0">
                <thead>
                  <tr>
                    <th colSpan={narrow ? 2 : 3} className={cx(tgCls, 'left-0 z-[5]')}>Nhân sự</th>
                    <th colSpan={6} className={tgCls}/>
                    <th colSpan={6} className={tgCls}>Công</th>
                    <th colSpan={4} className={tgCls}>Lương</th>
                    <th colSpan={8} className={tgCls}>Phụ cấp · KPI · Thưởng</th>
                    <th colSpan={3} className={tgCls}>Khấu trừ</th>
                    <th colSpan={6} className={tgCls}>Thanh toán</th>
                    <th colSpan={3} className={tgCls}>Nguồn chi</th>
                  </tr>
                  <tr>
                  <th className={cx(thCls, 'left-0 z-[4] w-[46px] min-w-[46px]')}>STT</th>
                  <th className={cx(thCls, 'left-[46px] z-[4] w-[84px] min-w-[84px] max-[700px]:hidden')}>Mã NV</th>
                  <th className={cx(thCls, 'left-[46px] min-[701px]:left-[130px] z-[4] w-[170px] min-w-[170px] text-left!')}>Họ và tên</th>
                  <th className={thCls}>Vị trí</th>
                  <th className={thCls}>Team</th>
                  <th className={thCls}>Khối</th>
                  <th className={thCls}>Thị trường</th>
                  <th className={thCls}>Ngày bắt đầu</th>
                  <th className={thCls}>Ngày chính thức</th>
                  <th className={thCls}>Công chuẩn</th>
                  <th className={thCls}>Tổng công</th>
                  <th className={thCls}>Công chính thức</th>
                  <th className={thCls}>Công thử việc</th>
                  <th className={thCls}>Ngày học việc</th>
                  <th className={thCls}>Số lần muộn</th>
                  <th className={thCls}>Lương cứng</th>
                  <th className={thCls}>Lương theo công</th>
                  <th className={thCls}>Lương thử việc</th>
                  <th className={thCls}>Lương 3 ngày đầu</th>
                  <th className={thCls}>Phụ cấp trách nhiệm</th>
                  <th className={thCls}>Phụ cấp khác</th>
                  <th className={thCls}>KPI/Win</th>
                  <th className={thCls}>KPI Ads</th>
                  <th className={thCls}>Cộng khác</th>
                  <th className={thCls}>Thưởng lễ</th>
                  <th className={thCls}>Thưởng tuần/tháng</th>
                  <th className={thCls}>Thưởng quý</th>
                  <th className={thCls}>BHXH</th>
                  <th className={thCls}>Phạt đi muộn</th>
                  <th className={thCls}>Trừ khác</th>
                  <th className={thCls}>Thực nhận</th>
                  <th className={thCls}>Đã trả</th>
                  <th className={thCls}>Còn lại</th>
                  <th className={thCls}>Hình thức</th>
                  <th className={thCls}>Lịch trả</th>
                  <th className={thCls}>Ghi chú</th>
                  <th className={thCls}>TK CTY</th>
                  <th className={thCls}>Tiền mặt</th>
                  <th className={thCls}>CK</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r, i) => {
                  const warnings = rowWarnings(r)
                  const locked = !!current?.locked
                  return (
                    <tr key={r.employee_uuid}>
                      <td className={cx(tdInput, 'sticky left-0 z-[1] text-center tabular-nums text-ink-3')}>{i + 1}</td>
                      <td className={cx(tdErp, 'sticky left-[46px] z-[1] tabular-nums max-[700px]:hidden')}>{r.code}</td>
                      <td className={cx(tdErp, 'sticky left-[46px] min-[701px]:left-[130px] z-[1] max-w-[190px]')}>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingRow(r)}
                            className="truncate border-0 bg-transparent p-0 text-left text-[13px] font-medium text-primary hover:underline"
                          >
                            {r.name}
                          </button>
                          {warnings.length > 0 && (
                            <span title={warnings.join(' · ')} className="shrink-0 cursor-help text-xs text-warning" aria-label={warnings.join(' · ')}>
                              ⚠
                            </span>
                          )}
                        </div>
                      </td>
                      <td className={tdErp}>{r.title}</td>
                      <td className={tdErp}>{r.department}</td>
                      <td className={tdErp}>{r.block}</td>
                      <td className={tdErp}>{r.market}</td>
                      <td className={cx(tdErp, 'text-center tabular-nums')}>{fmtDate(r.joined_on)}</td>
                      <td className={cx(tdErp, 'text-center tabular-nums')}>{fmtDate(r.official_on)}</td>
                      <td className={tdErpNum}>{r.standard}</td>
                      <td className={tdErpNum}>{r.days_official + r.days_probation}</td>
                      <td className={tdErpNum}><OverrideCell value={r.days_official} auto={r.auto.days_official}/></td>
                      <td className={tdErpNum}><OverrideCell value={r.days_probation} auto={r.auto.days_probation}/></td>
                      <td className={tdErpNum}><OverrideCell value={r.days_t3} auto={r.auto.days_t3}/></td>
                      <td className={tdErpNum}><OverrideCell value={r.late_count} auto={r.auto.late_count}/></td>
                      <td className={tdInputNum}>{fmtMoney(r.base_salary)}</td>
                      <td className={tdCalcNum}>{fmtMoney(r.byDays)}</td>
                      <td className={tdCalcNum}>{fmtMoney(r.trial)}</td>
                      <td className={tdCalcNum}>{fmtMoney(r.first3)}</td>
                      <td className={tdInputNum}>{fmtMoney(r.responsibility_allowance)}</td>
                      <td className={tdInputNum}>{fmtMoney(r.other_allowance)}</td>
                      <td className={tdInputNum}><MoneyCell value={r.kpi_win} disabled={locked} label={`KPI/Win ${r.name}`} onSave={(v) => saveInline(r, 'kpi_win', v)}/></td>
                      <td className={tdInputNum}><MoneyCell value={r.kpi_ads} disabled={locked} label={`KPI Ads ${r.name}`} onSave={(v) => saveInline(r, 'kpi_ads', v)}/></td>
                      <td className={tdInputNum} title={r.add_other_reason || undefined}>{fmtMoney(r.add_other)}</td>
                      <td className={tdInputNum}><MoneyCell value={r.bonus_holiday} disabled={locked} label={`Thưởng lễ ${r.name}`} onSave={(v) => saveInline(r, 'bonus_holiday', v)}/></td>
                      <td className={tdInputNum}><MoneyCell value={r.bonus_week_month} disabled={locked} label={`Thưởng tuần/tháng ${r.name}`} onSave={(v) => saveInline(r, 'bonus_week_month', v)}/></td>
                      <td className={tdInputNum}><MoneyCell value={r.bonus_quarter} disabled={locked} label={`Thưởng quý ${r.name}`} onSave={(v) => saveInline(r, 'bonus_quarter', v)}/></td>
                      <td className={tdCalcNum}>{fmtMoney(r.bhxh)}</td>
                      <td className={tdCalcNum}>{fmtMoney(r.late_fine)}</td>
                      <td className={tdInputNum} title={r.minus_other_reason || undefined}>{fmtMoney(r.minus_other)}</td>
                      <td className={cx(tdCalcNum, 'font-semibold')}>{fmtMoney(r.net)}</td>
                      <td className={tdInputNum}><MoneyCell value={r.paid} disabled={false} label={`Đã trả ${r.name}`} onSave={(v) => saveInline(r, 'paid', v)}/></td>
                      <td className={cx(tdCalcNum, 'font-semibold')}>{fmtMoney(r.due)}</td>
                      <td className={tdInput} title="Áp cho mọi tháng chưa chốt">
                        <PaymentMethodCell
                          value={r.payment_method}
                          locked={locked}
                          name={r.name}
                          onSave={(next) => savePaymentMethod(r, next)}
                        />
                      </td>
                      <td className={tdCalc}>{paySchedule(month, r.bhxh_enabled)}</td>
                      <td className={cx(tdInput, 'max-w-[200px] truncate')} title={r.note || undefined}>{r.note}</td>
                      <td className={tdCalcNum}><OverrideCell value={r.company_transfer} auto={r.auto.company_transfer} format={fmtMoney}/></td>
                      <td className={tdCalcNum}>{fmtMoney(r.cash)}</td>
                      <td className={tdCalcNum}>{fmtMoney(r.bank)}</td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td className={cx(tfCls, 'left-0 z-[4]')}/>
                  <td className={cx(tfCls, 'left-[46px] z-[4] max-[700px]:hidden')}/>
                  <td className={cx(tfCls, 'left-[46px] min-[701px]:left-[130px] z-[4] text-left!')}>Tổng ({filteredRows.length})</td>
                  <td className={tfCls}/>
                  <td className={tfCls}/>
                  <td className={tfCls}/>
                  <td className={tfCls}/>
                  <td className={tfCls}/>
                  <td className={tfCls}/>
                  <td className={tfCls}/>
                  <td className={tfCls}>{colSum.days_official + colSum.days_probation}</td>
                  <td className={tfCls}>{colSum.days_official}</td>
                  <td className={tfCls}>{colSum.days_probation}</td>
                  <td className={tfCls}>{colSum.days_t3}</td>
                  <td className={tfCls}>{colSum.late_count}</td>
                  <td className={tfCls}>{fmtMoney(colSum.base_salary)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.byDays)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.trial)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.first3)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.responsibility_allowance)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.other_allowance)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.kpi_win)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.kpi_ads)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.add_other)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.bonus_holiday)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.bonus_week_month)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.bonus_quarter)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.bhxh)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.late_fine)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.minus_other)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.net)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.paid)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.due)}</td>
                  <td className={tfCls}/>
                  <td className={tfCls}/>
                  <td className={tfCls}/>
                  <td className={tfCls}>{fmtMoney(colSum.company_transfer)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.cash)}</td>
                  <td className={tfCls}>{fmtMoney(colSum.bank)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
        </div>
      )}

      {editingRow && current && (
        <PayrollEditModal
          row={editingRow}
          month={month}
          locked={current.locked}
          onClose={() => setEditingRow(null)}
          onProfileSaved={() => loadMonth(month)}
          onEntrySaved={(updated) => replaceRow(updated)}
        />
      )}

      {confirmMode && (
        <ConfirmDialog
          title={confirmMode === 'lock' ? 'Chốt bảng lương' : 'Mở chốt bảng lương'}
          message={
            confirmMode === 'lock'
              ? `${notFinishedMonth ? 'Tháng chưa hết, công mới tính đến hôm nay. ' : ''}Sau khi chốt, nhân sự sẽ xem được phiếu lương tháng này.`
              : 'Mở chốt để tính lại công và chỉnh sửa bảng lương tháng này?'
          }
          confirmLabel={confirmMode === 'lock' ? 'Chốt bảng lương' : 'Mở chốt'}
          busy={locking}
          busyLabel="Đang xử lý…"
          tone="primary"
          icon="shield"
          onCancel={() => { if (!locking) setConfirmMode(null) }}
          onConfirm={() => void runLockToggle()}
        />
      )}
    </div>
  )
}
