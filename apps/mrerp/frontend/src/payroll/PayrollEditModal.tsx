import { useState } from 'react'
import { Modal, ModalHeader } from '../taskboard/shared'
import { Button, Notice, control, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { type EntryPatch, type PaymentMethod, type PayrollRow, type ProfilePatch, fmtMoney, payrollApi } from './api'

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
  const [baseSalary, setBaseSalary] = useState(String(row.base_salary))
  const [respAllow, setRespAllow] = useState(String(row.responsibility_allowance))
  const [otherAllow, setOtherAllow] = useState(String(row.other_allowance))
  const [phoneAllow, setPhoneAllow] = useState(String(row.phone_allowance))
  const [bhxhEnabled, setBhxhEnabled] = useState(row.bhxh_enabled)
  const [bhxhSalary, setBhxhSalary] = useState(String(row.bhxh_salary))
  const [officialOn, setOfficialOn] = useState(row.official_on ?? '')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(row.payment_method)
  const [savingProfile, setSavingProfile] = useState(false)
  const [profileErr, setProfileErr] = useState('')

  // Section 2: Monthly entry
  const [addOther, setAddOther] = useState(String(row.add_other))
  const [addReason, setAddReason] = useState(row.add_other_reason)
  const [minusOther, setMinusOther] = useState(String(row.minus_other))
  const [minusReason, setMinusReason] = useState(row.minus_other_reason)
  const [reduce85, setReduce85] = useState(row.reduce_85)
  const [reduceReason, setReduceReason] = useState(row.reduce_reason)
  const [note, setNote] = useState(row.note)

  const initDaysOff = row.days_official !== row.auto.days_official ? String(row.days_official) : ''
  const initDaysProb = row.days_probation !== row.auto.days_probation ? String(row.days_probation) : ''
  const initDaysT3 = row.days_t3 !== row.auto.days_t3 ? String(row.days_t3) : ''
  const initLate = row.late_count !== row.auto.late_count ? String(row.late_count) : ''
  const initCompany = row.company_transfer !== row.auto.company_transfer ? String(row.company_transfer) : ''

  const [daysOff, setDaysOff] = useState(initDaysOff)
  const [daysProb, setDaysProb] = useState(initDaysProb)
  const [daysT3, setDaysT3] = useState(initDaysT3)
  const [lateCount, setLateCount] = useState(initLate)
  const [companyTransfer, setCompanyTransfer] = useState(initCompany)
  const [savingEntry, setSavingEntry] = useState(false)
  const [entryErr, setEntryErr] = useState('')

  const profileDiff = (): ProfilePatch => {
    const p: ProfilePatch = {}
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

  const saveProfile = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (locked || savingProfile) return
    const diff = profileDiff()
    if (!Object.keys(diff).length) return
    setSavingProfile(true)
    setProfileErr('')
    try {
      await payrollApi.patchProfile(row.employee_uuid, diff)
      await onProfileSaved()
      if (hasEntryChanges) toast('Đã lưu khoản cố định')
      else onClose()
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : 'Không lưu được khoản cố định.')
    } finally {
      setSavingProfile(false)
    }
  }

  const saveEntry = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (savingEntry) return
    let diff: EntryPatch
    try {
      diff = entryDiff()
    } catch (err) {
      setEntryErr(err instanceof Error ? err.message : 'Dữ liệu không hợp lệ.')
      return
    }
    if (!Object.keys(diff).length) return
    setSavingEntry(true)
    setEntryErr('')
    try {
      const updated = await payrollApi.patchEntry(row.employee_uuid, month, diff)
      onEntrySaved(updated)
      if (hasProfileChanges) toast('Đã lưu điều chỉnh tháng')
      else onClose()
    } catch (err) {
      setEntryErr(err instanceof Error ? err.message : 'Không lưu được điều chỉnh tháng.')
    } finally {
      setSavingEntry(false)
    }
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
  const fieldCls = cx(control, 'tabular-nums')

  return (
    <Modal onClose={() => { if (!savingProfile && !savingEntry) onClose() }} className="max-w-2xl">
      <ModalHeader title={`Sửa lương — ${row.name}`} onClose={() => { if (!savingProfile && !savingEntry) onClose() }}/>
      <div className="grid min-h-0 gap-6 overflow-y-auto p-5">
        <form onSubmit={saveProfile} className="grid gap-3">
          <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
            <div>
              <h3 className="m-0 text-sm font-semibold text-ink">Khoản cố định</h3>
              <p className="m-0 text-xs text-ink-3">Áp cho mọi tháng chưa chốt</p>
            </div>
            <Button type="submit" size="sm" variant="primary" busy={savingProfile} disabled={locked || !hasProfileChanges || savingProfile}>
              Lưu cố định
            </Button>
          </div>
          {profileErr && <Notice tone="danger">{profileErr}</Notice>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-xs font-medium text-ink-2">
              <span>Lương cứng</span>
              <input className={fieldCls} inputMode="numeric" disabled={locked || savingProfile} value={baseSalary} onChange={(e) => setBaseSalary(e.target.value)}/>
            </label>
            <label className="grid gap-1 text-xs font-medium text-ink-2">
              <span>Phụ cấp trách nhiệm</span>
              <input className={fieldCls} inputMode="numeric" disabled={locked || savingProfile} value={respAllow} onChange={(e) => setRespAllow(e.target.value)}/>
            </label>
            <label className="grid gap-1 text-xs font-medium text-ink-2">
              <span>Phụ cấp khác</span>
              <input className={fieldCls} inputMode="numeric" disabled={locked || savingProfile} value={otherAllow} onChange={(e) => setOtherAllow(e.target.value)}/>
            </label>
            <label className="grid gap-1 text-xs font-medium text-ink-2">
              <span>Phụ cấp điện thoại <span className="font-normal text-ink-3">(chỉ dùng tính số chuyển khoản)</span></span>
              <input className={fieldCls} inputMode="numeric" disabled={locked || savingProfile} value={phoneAllow} onChange={(e) => setPhoneAllow(e.target.value)}/>
            </label>
            <label className="grid gap-1 text-xs font-medium text-ink-2">
              <span>Ngày chính thức</span>
              <input type="date" className={control} disabled={locked || savingProfile} value={officialOn} onChange={(e) => setOfficialOn(e.target.value)}/>
            </label>
            <label className="grid gap-1 text-xs font-medium text-ink-2">
              <span>Hình thức trả lương</span>
              <select className={control} disabled={locked || savingProfile} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}>
                <option value="transfer">Chuyển khoản</option>
                <option value="cash">Tiền mặt</option>
              </select>
            </label>
            <label className="flex items-center gap-2 pt-2 text-xs font-medium text-ink sm:col-span-2">
              <input type="checkbox" className="size-4 accent-primary" disabled={locked || savingProfile} checked={bhxhEnabled} onChange={(e) => setBhxhEnabled(e.target.checked)}/>
              <span>Đóng BHXH</span>
            </label>
            {bhxhEnabled && (
              <label className="grid gap-1 text-xs font-medium text-ink-2 sm:col-span-2">
                <span>Lương đóng BHXH</span>
                <input className={fieldCls} inputMode="numeric" disabled={locked || savingProfile} value={bhxhSalary} onChange={(e) => setBhxhSalary(e.target.value)}/>
              </label>
            )}
          </div>
        </form>

        <form onSubmit={saveEntry} className="grid gap-3">
          <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
            <div>
              <h3 className="m-0 text-sm font-semibold text-ink">Riêng tháng {month.split('-').reverse().join('/')}</h3>
              <p className="m-0 text-xs text-ink-3">{locked ? 'Tháng đã chốt: chỉ sửa được ghi chú.' : 'Để trống ô sửa đè để dùng số tự động.'}</p>
            </div>
            <Button type="submit" size="sm" variant="primary" busy={savingEntry} disabled={!hasEntryChanges || savingEntry}>
              Lưu tháng này
            </Button>
          </div>
          {entryErr && <Notice tone="danger">{entryErr}</Notice>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-xs font-medium text-ink-2">
              <span>Cộng khác</span>
              <input className={fieldCls} inputMode="numeric" disabled={locked || savingEntry} value={addOther} onChange={(e) => setAddOther(e.target.value)}/>
            </label>
            <label className="grid gap-1 text-xs font-medium text-ink-2">
              <span>Lý do cộng khác</span>
              <input className={control} disabled={locked || savingEntry} value={addReason} onChange={(e) => setAddReason(e.target.value)} placeholder="Bắt buộc nếu Cộng khác > 0"/>
            </label>
            <label className="grid gap-1 text-xs font-medium text-ink-2">
              <span>Trừ khác</span>
              <input className={fieldCls} inputMode="numeric" disabled={locked || savingEntry} value={minusOther} onChange={(e) => setMinusOther(e.target.value)}/>
            </label>
            <label className="grid gap-1 text-xs font-medium text-ink-2">
              <span>Lý do trừ khác</span>
              <input className={control} disabled={locked || savingEntry} value={minusReason} onChange={(e) => setMinusReason(e.target.value)} placeholder="Bắt buộc nếu Trừ khác > 0"/>
            </label>
            <label className="flex items-center gap-2 pt-1 text-xs font-medium text-ink">
              <input type="checkbox" className="size-4 accent-primary" disabled={locked || savingEntry} checked={reduce85} onChange={(e) => setReduce85(e.target.checked)}/>
              <span>Giảm lương còn 85%</span>
            </label>
            <label className="grid gap-1 text-xs font-medium text-ink-2">
              <span>Lý do giảm 85%</span>
              <input className={control} disabled={locked || savingEntry} value={reduceReason} onChange={(e) => setReduceReason(e.target.value)} placeholder="Bắt buộc nếu chọn giảm 85%"/>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <label className="grid gap-1 text-xs font-medium text-ink-2">
              <span>Công chính thức</span>
              <input className={fieldCls} inputMode="decimal" disabled={locked || savingEntry} value={daysOff} onChange={(e) => setDaysOff(e.target.value)} placeholder={`Tự động: ${row.auto.days_official}`}/>
            </label>
            <label className="grid gap-1 text-xs font-medium text-ink-2">
              <span>Công thử việc</span>
              <input className={fieldCls} inputMode="decimal" disabled={locked || savingEntry} value={daysProb} onChange={(e) => setDaysProb(e.target.value)} placeholder={`Tự động: ${row.auto.days_probation}`}/>
            </label>
            <label className="grid gap-1 text-xs font-medium text-ink-2">
              <span>Ngày học việc</span>
              <input className={fieldCls} inputMode="decimal" disabled={locked || savingEntry} value={daysT3} onChange={(e) => setDaysT3(e.target.value)} placeholder={`Tự động: ${row.auto.days_t3}`}/>
            </label>
            <label className="grid gap-1 text-xs font-medium text-ink-2">
              <span>Số lần muộn</span>
              <input className={fieldCls} inputMode="numeric" disabled={locked || savingEntry} value={lateCount} onChange={(e) => setLateCount(e.target.value)} placeholder={`Tự động: ${row.auto.late_count}`}/>
            </label>
            <label className="grid gap-1 text-xs font-medium text-ink-2 sm:col-span-2">
              <span>TK CTY (sửa đè)</span>
              <input className={fieldCls} inputMode="numeric" disabled={locked || savingEntry} value={companyTransfer} onChange={(e) => setCompanyTransfer(e.target.value)} placeholder={`Tự động: ${fmtMoney(row.auto.company_transfer)}`}/>
            </label>
          </div>

          <label className="grid gap-1 text-xs font-medium text-ink-2">
            <span>Ghi chú</span>
            <textarea className={cx(control, 'h-auto min-h-[68px] py-2')} maxLength={500} disabled={savingEntry} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ghi chú thêm cho kỳ lương này…"/>
          </label>
        </form>
      </div>
    </Modal>
  )
}
