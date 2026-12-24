import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AppIcon } from '../components/AppIcon'
import { Modal } from '../taskboard/shared'
import { Button, type IconName, Notice, Select } from '../ui/kit'
import { cx } from '../ui/tw'
import { type EntryPatch, type PaymentMethod, type PayrollRow, type ProfilePatch, fmtDate, fmtMoney, payrollApi } from './api'

function parseIntField(raw: string): number {
  const digits = raw.replace(/[^\d]/g, '')
  return digits ? Number(digits) : 0
}

function parseHalfStepField(raw: string, label: string): number | null {
  const s = raw.trim().replace(',', '.')
  if (!s) return null
  const n = Number(s)
  if (!Number.isFinite(n) || n < 0 || Math.round(n * 2) !== n * 2) {
    throw new Error(`${label} phải là số không âm, bội số 0,5`)
  }
  return n
}

function parseNonNegIntOrNull(raw: string, label: string): number | null {
  const s = raw.trim()
  if (!s) return null
  if (!/^\d+$/.test(s)) throw new Error(`${label} phải là số nguyên không âm`)
  return Number(s)
}

const plainCls =
  'h-10! max-sm:h-11! w-full rounded-md! border border-transparent! bg-transparent! px-2! text-[15px]! text-ink outline-none! transition-colors placeholder:text-ink-3 hover:bg-surface-2! focus:border-primary! focus:bg-surface! disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent!'

const readOnlyCls = 'block px-2 py-2 text-[15px] text-ink'

function Prop({
  label,
  icon,
  hint,
  children,
}: {
  label: string
  icon: IconName
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="grid min-h-11 grid-cols-[14rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 max-sm:grid-cols-[8.5rem_minmax(0,1fr)]">
      <div className="flex min-w-0 items-center gap-2 text-[15px] text-ink-3" title={hint}>
        <span className="shrink-0"><AppIcon name={icon} size={15}/></span>
        <span className="leading-snug">{label}</span>
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

function GroupHeader({ title, note }: { title: string; note?: string }) {
  return (
    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 border-b border-line pb-1.5">
      <h3 className="m-0 text-sm font-semibold uppercase tracking-wide text-ink-3">{title}</h3>
      {note && <span className="text-xs text-ink-3">{note}</span>}
    </div>
  )
}

function MoneyInput({
  value,
  onChange,
  disabled,
  placeholder,
  allowEmpty = false,
  ariaLabel,
}: {
  value: string
  onChange: (next: string) => void
  disabled: boolean
  placeholder?: string
  allowEmpty?: boolean
  ariaLabel: string
}) {
  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label={ariaLabel}
      disabled={disabled}
      placeholder={placeholder}
      value={value}
      onFocus={(e) => {
        if (value === '0') e.currentTarget.select()
      }}
      onChange={(e) => onChange(e.target.value)}
      onBlur={() => {
        if (allowEmpty && value.trim() === '') {
          onChange('')
          return
        }
        onChange(fmtMoney(parseIntField(value)))
      }}
      className={cx(plainCls, 'text-left tabular-nums')}
    />
  )
}

function Switch({
  checked,
  disabled,
  ariaLabel,
  onChange,
}: {
  checked: boolean
  disabled: boolean
  ariaLabel: string
  onChange: (next: boolean) => void
}) {
  return (
    <label className={cx('inline-flex items-center px-2 py-1.5', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
      <input
        type="checkbox"
        aria-label={ariaLabel}
        className="peer sr-only"
        disabled={disabled}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="relative h-5 w-9 shrink-0 rounded-full bg-line-2 transition-colors after:absolute after:top-0.5 after:left-0.5 after:size-4 after:rounded-full after:bg-white after:shadow-xs after:transition-transform peer-checked:bg-primary peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-primary/40"/>
    </label>
  )
}

export function PayrollEditModal({
  row,
  month,
  locked,
  onClose,
  onProfileSaved,
  onEntrySaved,
}: {
  row: PayrollRow
  month: string
  locked: boolean
  onClose: () => void
  onProfileSaved: () => Promise<void>
  onEntrySaved: (updated: PayrollRow) => void
}) {
  // Section 1: Profile (fixed across unlocked months)
  const [baseSalary, setBaseSalary] = useState(() => fmtMoney(row.base_salary))
  const [respAllow, setRespAllow] = useState(() => fmtMoney(row.responsibility_allowance))
  const [otherAllow, setOtherAllow] = useState(() => fmtMoney(row.other_allowance))
  const [phoneAllow, setPhoneAllow] = useState(() => fmtMoney(row.phone_allowance))
  const [bhxhEnabled, setBhxhEnabled] = useState(row.bhxh_enabled)
  const [bhxhSalary, setBhxhSalary] = useState(() => fmtMoney(row.bhxh_salary))
  const [officialOn, setOfficialOn] = useState(row.official_on ?? '')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(row.payment_method)

  // Section 2: Monthly entry
  const [addOther, setAddOther] = useState(() => fmtMoney(row.add_other))
  const [addReason, setAddReason] = useState(row.add_other_reason)
  const [minusOther, setMinusOther] = useState(() => fmtMoney(row.minus_other))
  const [minusReason, setMinusReason] = useState(row.minus_other_reason)
  const [reduce85, setReduce85] = useState(row.reduce_85)
  const [reduceReason, setReduceReason] = useState(row.reduce_reason)
  const [note, setNote] = useState(row.note)

  const initDaysOff = row.days_official !== row.auto.days_official ? String(row.days_official) : ''
  const initDaysProb = row.days_probation !== row.auto.days_probation ? String(row.days_probation) : ''
  const initDaysT3 = row.days_t3 !== row.auto.days_t3 ? String(row.days_t3) : ''
  const initLate = row.late_count !== row.auto.late_count ? String(row.late_count) : ''
  const initCompany = row.company_transfer !== row.auto.company_transfer ? fmtMoney(row.company_transfer) : ''

  const [daysOff, setDaysOff] = useState(initDaysOff)
  const [daysProb, setDaysProb] = useState(initDaysProb)
  const [daysT3, setDaysT3] = useState(initDaysT3)
  const [lateCount, setLateCount] = useState(initLate)
  const [companyTransfer, setCompanyTransfer] = useState(initCompany)

  const [saving, setSaving] = useState(false)
  const [errMsg, setErrMsg] = useState('')
  const errRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (errMsg) errRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [errMsg])

  const profileDiff = (): ProfilePatch => {
    const p: ProfilePatch = {}
    if (locked) return p
    const b = parseIntField(baseSalary)
    const r = parseIntField(respAllow)
    const o = parseIntField(otherAllow)
    const ph = parseIntField(phoneAllow)
    const bs = parseIntField(bhxhSalary)
    if (b !== row.base_salary) p.base_salary = b
    if (r !== row.responsibility_allowance) p.responsibility_allowance = r
    if (o !== row.other_allowance) p.other_allowance = o
    if (ph !== row.phone_allowance) p.phone_allowance = ph
    if (bhxhEnabled !== row.bhxh_enabled) p.bhxh_enabled = bhxhEnabled
    if (bs !== row.bhxh_salary) p.bhxh_salary = bs
    if (officialOn !== (row.official_on ?? '')) p.official_on = officialOn || null
    if (paymentMethod !== row.payment_method) p.payment_method = paymentMethod
    return p
  }

  const entryDiff = (): EntryPatch => {
    const e: EntryPatch = {}
    if (locked) {
      if (note.trim() !== row.note) e.note = note.trim()
      return e
    }
    const ao = parseIntField(addOther)
    const mo = parseIntField(minusOther)
    if (ao !== row.add_other) e.add_other = ao
    if (addReason.trim() !== row.add_other_reason) e.add_other_reason = addReason.trim()
    if (mo !== row.minus_other) e.minus_other = mo
    if (minusReason.trim() !== row.minus_other_reason) e.minus_other_reason = minusReason.trim()
    if (reduce85 !== row.reduce_85) e.reduce_85 = reduce85
    if (reduceReason.trim() !== row.reduce_reason) e.reduce_reason = reduceReason.trim()
    if (note.trim() !== row.note) e.note = note.trim()
    if (daysOff !== initDaysOff) e.days_official = parseHalfStepField(daysOff, 'Công chính thức')
    if (daysProb !== initDaysProb) e.days_probation = parseHalfStepField(daysProb, 'Công thử việc')
    if (daysT3 !== initDaysT3) e.days_t3 = parseHalfStepField(daysT3, 'Ngày học việc')
    if (lateCount !== initLate) e.late_count = parseNonNegIntOrNull(lateCount, 'Số lần muộn')
    if (companyTransfer !== initCompany) {
      e.company_transfer = companyTransfer.trim() === '' ? null : parseIntField(companyTransfer)
    }
    return e
  }

  const hasProfileChanges = Object.keys(profileDiff()).length > 0
  const hasEntryChanges = (() => {
    if (locked) return note.trim() !== row.note
    return (
      parseIntField(addOther) !== row.add_other ||
      addReason.trim() !== row.add_other_reason ||
      parseIntField(minusOther) !== row.minus_other ||
      minusReason.trim() !== row.minus_other_reason ||
      reduce85 !== row.reduce_85 ||
      reduceReason.trim() !== row.reduce_reason ||
      note.trim() !== row.note ||
      daysOff !== initDaysOff ||
      daysProb !== initDaysProb ||
      daysT3 !== initDaysT3 ||
      lateCount !== initLate ||
      companyTransfer !== initCompany
    )
  })()
  const hasChanges = hasProfileChanges || hasEntryChanges

  const handleSave = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (saving || !hasChanges) return

    let eDiff: EntryPatch
    try {
      eDiff = entryDiff()
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Dữ liệu không hợp lệ.')
      return
    }
    const pDiff = profileDiff()
    const needProfile = !locked && Object.keys(pDiff).length > 0
    const needEntry = Object.keys(eDiff).length > 0
    if (!needProfile && !needEntry) return

    setSaving(true)
    setErrMsg('')
    let profileSaved = false
    try {
      if (needProfile) {
        await payrollApi.patchProfile(row.employee_uuid, pDiff)
        profileSaved = true
      }
      let updatedRow: PayrollRow | null = null
      if (needEntry) {
        updatedRow = await payrollApi.patchEntry(row.employee_uuid, month, eDiff)
      }
      if (profileSaved) await onProfileSaved()
      else if (updatedRow) onEntrySaved(updatedRow)
      onClose()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không lưu được thay đổi.'
      if (profileSaved) {
        await onProfileSaved().catch(() => {})
        setErrMsg(`Khoản cố định đã lưu, phần tháng chưa lưu: ${msg}`)
      } else {
        setErrMsg(msg)
      }
    } finally {
      setSaving(false)
    }
  }

  const meta = [row.code, row.title, row.department].filter(Boolean).join(' · ')
  const monthLabel = month.split('-').reverse().join('/')
  const addOtherVal = parseIntField(addOther)
  const minusOtherVal = parseIntField(minusOther)

  return (
    <Modal onClose={() => { if (!saving) onClose() }} className="fixed! inset-0 h-dvh max-h-none! w-full max-w-none rounded-none!">
      <form onSubmit={handleSave} className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-5 py-3 max-sm:px-4">
          <button
            type="button"
            aria-label="Quay lại"
            disabled={saving}
            onClick={onClose}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-ctl px-2.5 text-sm font-medium text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
          >
            <AppIcon name="chevronLeft" size={16}/>
            <span>Bảng lương</span>
          </button>
          <div className="flex items-center gap-2">
            <Button type="button" size="md" variant="secondary" disabled={saving} onClick={onClose}>
              Hủy
            </Button>
            <Button type="submit" size="md" variant="primary" busy={saving} disabled={!hasChanges || saving}>
              Lưu
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-6 py-8 max-sm:px-4 max-sm:py-5">
            <h1 className="m-0 text-3xl font-bold text-ink max-sm:text-2xl">{row.name}</h1>
            {meta && <p className="mt-1 mb-0 text-sm text-ink-3">{meta}</p>}

            <div className="mt-5 grid grid-cols-3 gap-4 rounded-card bg-surface-2 p-4 max-sm:grid-cols-1 max-sm:gap-3">
              <div>
                <div className="text-xs text-ink-3">Thực nhận tháng {monthLabel}</div>
                <div className="mt-0.5 text-xl font-semibold text-ink tabular-nums">{fmtMoney(row.net)} đ</div>
              </div>
              <div>
                <div className="text-xs text-ink-3">Đã trả</div>
                <div className="mt-0.5 text-xl font-semibold text-ink tabular-nums">{fmtMoney(row.paid)} đ</div>
              </div>
              <div>
                <div className="text-xs text-ink-3">Còn lại</div>
                <div className="mt-0.5 text-xl font-semibold text-ink tabular-nums">{fmtMoney(row.due)} đ</div>
              </div>
            </div>

            {errMsg && (
              <div ref={errRef} className="mt-4">
                <Notice tone="danger">{errMsg}</Notice>
              </div>
            )}

            <section className="mt-8">
            <GroupHeader title="Khoản cố định" note="Áp cho mọi tháng chưa chốt"/>
            <Prop label="Lương cứng" icon="coins">
              {locked ? <span className={cx(readOnlyCls, 'tabular-nums')}>{fmtMoney(row.base_salary)}</span> : (
                <MoneyInput ariaLabel="Lương cứng" disabled={saving} value={baseSalary} onChange={setBaseSalary}/>
              )}
            </Prop>
            <Prop label="Phụ cấp trách nhiệm" icon="rewards">
              {locked ? <span className={cx(readOnlyCls, 'tabular-nums')}>{fmtMoney(row.responsibility_allowance)}</span> : (
                <MoneyInput ariaLabel="Phụ cấp trách nhiệm" disabled={saving} value={respAllow} onChange={setRespAllow}/>
              )}
            </Prop>
            <Prop label="Phụ cấp khác" icon="plus">
              {locked ? <span className={cx(readOnlyCls, 'tabular-nums')}>{fmtMoney(row.other_allowance)}</span> : (
                <MoneyInput ariaLabel="Phụ cấp khác" disabled={saving} value={otherAllow} onChange={setOtherAllow}/>
              )}
            </Prop>
            <Prop label="Phụ cấp điện thoại" icon="plug" hint="Chỉ dùng tính số chuyển khoản">
              {locked ? <span className={cx(readOnlyCls, 'tabular-nums')}>{fmtMoney(row.phone_allowance)}</span> : (
                <MoneyInput ariaLabel="Phụ cấp điện thoại" disabled={saving} value={phoneAllow} onChange={setPhoneAllow}/>
              )}
            </Prop>
            <Prop label="Ngày chính thức" icon="calendar">
              {locked ? <span className={cx(readOnlyCls, 'tabular-nums')}>{fmtDate(row.official_on)}</span> : (
                <input type="date" aria-label="Ngày chính thức" className={plainCls} disabled={saving} value={officialOn} onChange={(e) => setOfficialOn(e.target.value)}/>
              )}
            </Prop>
            <Prop label="Hình thức" icon="receipt">
              {locked ? <span className={readOnlyCls}>{row.payment_method === 'cash' ? 'Tiền mặt' : 'Chuyển khoản'}</span> : (
                <Select aria-label="Hình thức" className={plainCls} disabled={saving} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}>
                  <option value="transfer">Chuyển khoản</option>
                  <option value="cash">Tiền mặt</option>
                </Select>
              )}
            </Prop>
            <Prop label="Đóng BHXH" icon="shield">
              {locked ? <span className={readOnlyCls}>{row.bhxh_enabled ? 'Có' : 'Không'}</span> : (
                <Switch ariaLabel="Đóng BHXH" checked={bhxhEnabled} disabled={saving} onChange={setBhxhEnabled}/>
              )}
            </Prop>
            {(locked ? row.bhxh_enabled : bhxhEnabled) && (
              <Prop label="Lương đóng BHXH" icon="coins">
                {locked ? <span className={cx(readOnlyCls, 'tabular-nums')}>{fmtMoney(row.bhxh_salary)}</span> : (
                  <MoneyInput ariaLabel="Lương đóng BHXH" disabled={saving} value={bhxhSalary} onChange={setBhxhSalary}/>
                )}
              </Prop>
            )}
          </section>

          <section className="mt-8">
            <GroupHeader title={`Riêng tháng ${monthLabel}`}/>
            <Prop label="Cộng khác" icon="plus">
              {locked ? <span className={cx(readOnlyCls, 'tabular-nums')}>{fmtMoney(row.add_other)}</span> : (
                <MoneyInput ariaLabel="Cộng khác" disabled={saving} value={addOther} onChange={setAddOther}/>
              )}
            </Prop>
            {(locked ? row.add_other > 0 : addOtherVal > 0) && (
              <Prop label="Lý do cộng" icon="edit">
                {locked ? <span className={readOnlyCls}>{row.add_other_reason || '—'}</span> : (
                  <input aria-label="Lý do cộng" className={plainCls} disabled={saving} value={addReason} onChange={(e) => setAddReason(e.target.value)} placeholder="Bắt buộc khi Cộng khác > 0"/>
                )}
              </Prop>
            )}
            <Prop label="Trừ khác" icon="returned">
              {locked ? <span className={cx(readOnlyCls, 'tabular-nums')}>{fmtMoney(row.minus_other)}</span> : (
                <MoneyInput ariaLabel="Trừ khác" disabled={saving} value={minusOther} onChange={setMinusOther}/>
              )}
            </Prop>
            {(locked ? row.minus_other > 0 : minusOtherVal > 0) && (
              <Prop label="Lý do trừ" icon="edit">
                {locked ? <span className={readOnlyCls}>{row.minus_other_reason || '—'}</span> : (
                  <input aria-label="Lý do trừ" className={plainCls} disabled={saving} value={minusReason} onChange={(e) => setMinusReason(e.target.value)} placeholder="Bắt buộc khi Trừ khác > 0"/>
                )}
              </Prop>
            )}
            <Prop label="Giảm còn 85%" icon="trend">
              {locked ? <span className={readOnlyCls}>{row.reduce_85 ? 'Có' : 'Không'}</span> : (
                <Switch ariaLabel="Giảm còn 85%" checked={reduce85} disabled={saving} onChange={setReduce85}/>
              )}
            </Prop>
            {(locked ? row.reduce_85 : reduce85) && (
              <Prop label="Lý do giảm" icon="edit">
                {locked ? <span className={readOnlyCls}>{row.reduce_reason || '—'}</span> : (
                  <input aria-label="Lý do giảm" className={plainCls} disabled={saving} value={reduceReason} onChange={(e) => setReduceReason(e.target.value)} placeholder="Bắt buộc khi giảm 85%"/>
                )}
              </Prop>
            )}
          </section>

          <section className="mt-8">
            <GroupHeader title="Công" note="Để trống = tự động"/>
            <Prop label="Công chính thức" icon="calendar">
              {locked ? <span className={cx(readOnlyCls, 'tabular-nums')}>{row.days_official}</span> : (
                <input aria-label="Công chính thức" className={cx(plainCls, 'tabular-nums')} inputMode="decimal" disabled={saving} value={daysOff} onChange={(e) => setDaysOff(e.target.value)} placeholder={`Tự động: ${row.auto.days_official}`}/>
              )}
            </Prop>
            <Prop label="Công thử việc" icon="calendar">
              {locked ? <span className={cx(readOnlyCls, 'tabular-nums')}>{row.days_probation}</span> : (
                <input aria-label="Công thử việc" className={cx(plainCls, 'tabular-nums')} inputMode="decimal" disabled={saving} value={daysProb} onChange={(e) => setDaysProb(e.target.value)} placeholder={`Tự động: ${row.auto.days_probation}`}/>
              )}
            </Prop>
            <Prop label="Ngày học việc" icon="calendar">
              {locked ? <span className={cx(readOnlyCls, 'tabular-nums')}>{row.days_t3}</span> : (
                <input aria-label="Ngày học việc" className={cx(plainCls, 'tabular-nums')} inputMode="decimal" disabled={saving} value={daysT3} onChange={(e) => setDaysT3(e.target.value)} placeholder={`Tự động: ${row.auto.days_t3}`}/>
              )}
            </Prop>
            <Prop label="Số lần muộn" icon="bell">
              {locked ? <span className={cx(readOnlyCls, 'tabular-nums')}>{row.late_count}</span> : (
                <input aria-label="Số lần muộn" className={cx(plainCls, 'tabular-nums')} inputMode="numeric" disabled={saving} value={lateCount} onChange={(e) => setLateCount(e.target.value)} placeholder={`Tự động: ${row.auto.late_count}`}/>
              )}
            </Prop>
            <Prop label="TK CTY" icon="building">
              {locked ? <span className={cx(readOnlyCls, 'tabular-nums')}>{fmtMoney(row.company_transfer)}</span> : (
                <MoneyInput ariaLabel="TK CTY" allowEmpty disabled={saving} value={companyTransfer} onChange={setCompanyTransfer} placeholder={`Tự động: ${fmtMoney(row.auto.company_transfer)}`}/>
              )}
            </Prop>
          </section>

          <section className="mt-8">
            <GroupHeader title="Ghi chú"/>
            <textarea
              aria-label="Ghi chú"
              rows={4}
              maxLength={500}
              disabled={saving}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ghi chú thêm cho kỳ lương này…"
              className={cx(plainCls, 'h-auto! min-h-[104px] py-2! resize-y')}
            />
          </section>
          </div>
        </div>
      </form>
    </Modal>
  )
}
