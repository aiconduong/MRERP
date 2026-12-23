import { useCallback, useEffect, useRef, useState } from 'react'
import { initials } from '../taskboard/shared'
import { Avatar, Button, Card, EmptyState, Notice, PageHeader, Skeleton, surface } from '../ui/kit'
import { cx } from '../ui/tw'
import { type PayrollMineResponse, fmtDate, fmtMoney, paySchedule, payrollApi, previousVnMonth } from './api'

function Line({
  label,
  value,
  muted = false,
  minus = false,
  bold = false,
  topBorder = false,
}: {
  label: string
  value: number
  muted?: boolean
  minus?: boolean
  bold?: boolean
  topBorder?: boolean
}) {
  const zero = value === 0
  return (
    <div className={cx('flex items-baseline justify-between gap-3 py-2 text-sm', topBorder ? 'mt-1 border-t-2 border-line pt-2.5 font-semibold' : 'border-b border-line last:border-b-0')}>
      <span className={cx('min-w-0 break-words', bold ? 'font-semibold text-ink' : muted ? 'text-ink-3' : 'text-ink-2')}>{label}</span>
      <span className={cx('shrink-0 tabular-nums whitespace-nowrap', zero ? 'text-ink-3' : minus ? 'text-danger' : muted ? 'text-ink-3' : 'text-ink', bold && 'font-semibold')}>
        {minus && !zero ? `−${fmtMoney(value)} đ` : `${fmtMoney(value)} đ`}
      </span>
    </div>
  )
}

export function MyPayslip() {
  const [month, setMonth] = useState(previousVnMonth)
  const [data, setData] = useState<PayrollMineResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const reqIdRef = useRef(0)

  const reload = useCallback((targetMonth: string) => {
    const id = ++reqIdRef.current
    const ctrl = new AbortController()
    setLoading(true)
    setError('')
    payrollApi.mine(targetMonth, ctrl.signal)
      .then((res) => { if (id === reqIdRef.current) setData(res) })
      .catch((err) => {
        if (!ctrl.signal.aborted && id === reqIdRef.current) {
          setError(err instanceof Error ? err.message : 'Không tải được phiếu lương.')
        }
      })
      .finally(() => { if (id === reqIdRef.current) setLoading(false) })
    return () => ctrl.abort()
  }, [])

  useEffect(() => reload(month), [month, reload])

  const current = data?.month === month ? data : null
  const [yyyy, mm] = month.split('-')
  const row = current?.row ?? null

  return (
    <div className="tw mx-auto grid w-full max-w-5xl min-w-0 gap-4">
      <PageHeader
        title="Lương của tôi"
        actions={
          <input
            type="month"
            aria-label="Tháng"
            value={month}
            onChange={(e) => { if (e.target.value) setMonth(e.target.value) }}
            className="h-9! rounded-ctl! border border-line-2! bg-surface px-3 text-sm text-ink outline-none! focus:border-primary!"
          />
        }
      />

      {error ? (
        <Notice tone="danger">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button size="xs" variant="secondary" onClick={() => reload(month)}>Thử lại</Button>
          </div>
        </Notice>
      ) : loading && !current ? (
        <div className={cx(surface, 'grid gap-3 p-5')}>
          <Skeleton className="h-14 w-full"/>
          <Skeleton className="h-24 w-full"/>
          <Skeleton className="h-48 w-full"/>
        </div>
      ) : !current?.locked ? (
        <div className={surface}>
          <EmptyState icon="receipt" title={`Bảng lương tháng ${mm}/${yyyy} chưa được chốt`} description="Khi HCNS chốt bảng lương tháng này, phiếu lương của bạn sẽ hiện ở đây."/>
        </div>
      ) : !row ? (
        <div className={surface}>
          <EmptyState icon="receipt" title="Bạn không có trong bảng lương tháng này"/>
        </div>
      ) : (
        <>
          <div className={cx(surface, 'grid gap-4 p-5')}>
            <div className="flex items-center gap-3">
              <Avatar name={initials(row.name)} seed={row.employee_uuid} size={44}/>
              <div className="min-w-0">
                <div className="truncate text-base font-semibold text-ink">{row.name}</div>
                <div className="truncate text-xs text-ink-3">{row.code}{row.title ? ` · ${row.title}` : ''}</div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 border-t border-line pt-4 sm:grid-cols-3 lg:grid-cols-5">
              <div><div className="text-xs text-ink-3">Phòng ban</div><div className="text-sm font-medium text-ink">{row.department || '—'}</div></div>
              <div><div className="text-xs text-ink-3">Khối</div><div className="text-sm font-medium text-ink">{row.block || '—'}</div></div>
              <div><div className="text-xs text-ink-3">Thị trường</div><div className="text-sm font-medium text-ink">{row.market || '—'}</div></div>
              <div><div className="text-xs text-ink-3">Ngày bắt đầu</div><div className="text-sm font-medium text-ink tabular-nums">{fmtDate(row.joined_on)}</div></div>
              <div><div className="text-xs text-ink-3">Ngày chính thức</div><div className="text-sm font-medium text-ink tabular-nums">{fmtDate(row.official_on)}</div></div>
              <div><div className="text-xs text-ink-3">Công chính thức</div><div className="text-sm font-medium text-ink tabular-nums">{row.days_official}</div></div>
              <div><div className="text-xs text-ink-3">Công thử việc</div><div className="text-sm font-medium text-ink tabular-nums">{row.days_probation}</div></div>
              <div><div className="text-xs text-ink-3">Ngày học việc</div><div className="text-sm font-medium text-ink tabular-nums">{row.days_t3}</div></div>
              <div><div className="text-xs text-ink-3">Công chuẩn</div><div className="text-sm font-medium text-ink tabular-nums">{row.standard}</div></div>
              <div><div className="text-xs text-ink-3">Số lần muộn</div><div className="text-sm font-medium text-ink tabular-nums">{row.late_count}</div></div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 rounded-card bg-primary p-5 text-white shadow-card sm:grid-cols-3">
            <div>
              <div className="text-xs opacity-85">Thực nhận</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{fmtMoney(row.net)} đ</div>
            </div>
            <div>
              <div className="text-xs opacity-85">Đã trả</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{fmtMoney(row.paid)} đ</div>
            </div>
            <div>
              <div className="text-xs opacity-85">Còn lại</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{fmtMoney(row.due)} đ</div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
            <Card title="Thu nhập">
              <Line label="Lương cứng (tham chiếu)" value={row.base_salary} muted/>
              <Line label="Lương theo công" value={row.byDays}/>
              <Line label="Lương thử việc" value={row.trial}/>
              <Line label="Lương 3 ngày đầu" value={row.first3}/>
              <Line label="Phụ cấp trách nhiệm" value={row.responsibility_allowance}/>
              <Line label="Phụ cấp khác" value={row.other_allowance}/>
              <Line label="KPI/Win" value={row.kpi_win}/>
              <Line label="KPI Ads" value={row.kpi_ads}/>
              <Line label={row.add_other_reason ? `Cộng khác (${row.add_other_reason})` : 'Cộng khác'} value={row.add_other}/>
              <Line label="Thưởng lễ" value={row.bonus_holiday}/>
              <Line label="Thưởng tuần/tháng" value={row.bonus_week_month}/>
              <Line label="Thưởng quý" value={row.bonus_quarter}/>
              {row.reduce_85 && (
                <div className="py-2 text-xs font-medium text-warning">
                  Giảm còn 85%{row.reduce_reason ? `: ${row.reduce_reason}` : ''}
                </div>
              )}
              <Line label="Tổng thu nhập" value={row.gross} bold topBorder/>
            </Card>

            <div className="grid gap-4">
              <Card title="Khấu trừ">
                <Line label="BHXH" value={row.bhxh} minus/>
                <Line label={row.late_count > 0 ? `Phạt đi muộn (${row.late_count} lần)` : 'Phạt đi muộn'} value={row.late_fine} minus/>
                <Line label={row.minus_other_reason ? `Trừ khác (${row.minus_other_reason})` : 'Trừ khác'} value={row.minus_other} minus/>
                <Line label="Tổng khấu trừ" value={row.bhxh + row.late_fine + row.minus_other} minus bold topBorder/>
              </Card>

              <Card title="Thanh toán">
                <div className="flex items-baseline justify-between gap-3 border-b border-line py-2 text-sm last:border-b-0">
                  <span className="text-ink-2">Lịch trả</span>
                  <span className="font-medium text-ink">{paySchedule(month, row.bhxh_enabled)}</span>
                </div>
                {row.company_transfer !== 0 && <Line label="TK CTY" value={row.company_transfer}/>}
                {row.cash !== 0 && <Line label="Tiền mặt" value={row.cash}/>}
                {row.bank !== 0 && <Line label="CK" value={row.bank}/>}
                {row.note && (
                  <div className="flex items-baseline justify-between gap-3 pt-2 text-sm">
                    <span className="shrink-0 text-ink-2">Ghi chú</span>
                    <span className="text-right text-ink break-words">{row.note}</span>
                  </div>
                )}
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
