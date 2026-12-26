import type { Employee } from '../types'
import { titleOf } from '../people/presentation'
import { AppIcon } from '../components/AppIcon'
import { Button, buttonClass, control } from '../ui/kit'
import { cx } from '../ui/tw'

export type ProfileForm = { display_name: string; date_of_birth: string; phone: string; email: string; address: string; bank_name: string; bank_account: string }
export const formOf = (e: Employee): ProfileForm => ({ display_name: e.display_name ?? '', date_of_birth: e.date_of_birth ?? '', phone: e.phone ?? '', email: e.email ?? '', address: e.address ?? '', bank_name: e.bank_name ?? '', bank_account: e.bank_account ?? '' })
export type ProfileKey = keyof ProfileForm | 'bank_qr'
/** What every profile must have; the server checks the same list. */
export const profileLabels: Record<ProfileKey, string> = { display_name: 'Họ và tên', date_of_birth: 'Ngày sinh', phone: 'Số điện thoại', email: 'Email', address: 'Địa chỉ', bank_name: 'Ngân hàng', bank_account: 'Số tài khoản', bank_qr: 'Mã QR ngân hàng' }
export const missingOf = (form: ProfileForm, qr?: string | null) => (Object.keys(profileLabels) as ProfileKey[]).filter(key => key === 'bank_qr' ? !qr : !form[key].trim())

const label = 'grid content-start gap-1.5 text-[13px] font-medium text-ink'
const banks = ['Vietcombank', 'Techcombank', 'MB Bank', 'VietinBank', 'BIDV', 'Agribank', 'ACB', 'VPBank', 'TPBank', 'Sacombank']

/** The fields a person fills about themselves: Hồ sơ của tôi and the first-sign-in screen draw the same ones. */
export function ProfileFields({ employee, form, onForm, onQr, onDropQr, missing = [], locked = false }: {
  employee: Employee; form: ProfileForm; onForm: (form: ProfileForm) => void; onQr: (file?: File) => void; onDropQr: () => void; /** still empty: marked on the field */ missing?: ProfileKey[]; locked?: boolean
}) {
  const box = (key: ProfileKey, extra = '') => cx(control, missing.includes(key) && 'border-danger/60!', locked && 'bg-surface-2! text-ink-2', extra)
  const name = (key: ProfileKey) => <span>{profileLabels[key]}{missing.includes(key) && <span className="ml-1.5 text-xs font-medium text-danger">chưa điền</span>}</span>
  const set = (key: keyof ProfileForm, value: string) => onForm({ ...form, [key]: value })
  return <>
    <label className={cx(label, 'sm:col-span-2')}>{name('display_name')}<input className={box('display_name')} readOnly={locked} value={form.display_name} onChange={e => set('display_name', e.target.value)}/></label>
    <label className={label}>{name('date_of_birth')}<input className={box('date_of_birth')} type="date" readOnly={locked} value={form.date_of_birth} onChange={e => set('date_of_birth', e.target.value)}/></label>
    <label className={label}>Mã nhân sự<input className={cx(control, 'font-mono')} value={employee.employee_code} disabled/></label>
    <label className={cx(label, 'sm:col-span-2')}>Vị trí<input className={cx(control, 'bg-surface-2! text-ink-2')} value={titleOf(employee) || 'Chưa được gán'} readOnly/></label>
    <label className={label}>{name('phone')}<input className={box('phone')} type="tel" inputMode="tel" autoComplete="tel" readOnly={locked} value={form.phone} onChange={e => set('phone', e.target.value)}/></label>
    <label className={label}>{name('email')}<input className={box('email')} type="email" autoComplete="email" readOnly={locked} value={form.email} onChange={e => set('email', e.target.value)}/></label>
    <label className={cx(label, 'sm:col-span-2')}>{name('address')}<textarea className={box('address', 'h-auto min-h-20 py-2')} readOnly={locked} value={form.address} onChange={e => set('address', e.target.value)}/></label>
    <label className={label}>{name('bank_name')}<input className={box('bank_name')} list="banks" readOnly={locked} value={form.bank_name} onChange={e => set('bank_name', e.target.value)}/></label>
    <label className={label}>{name('bank_account')}<input className={box('bank_account', 'font-mono')} inputMode="numeric" readOnly={locked} value={form.bank_account} onChange={e => set('bank_account', e.target.value.replace(/[^0-9]/g, ''))}/></label>
    <div className={cx(label, 'sm:col-span-2')}>{name('bank_qr')}
      {employee.bank_qr_url ? <div className="flex items-center gap-4 rounded-card border border-line bg-surface-2 p-3">
        <img src={employee.bank_qr_url} alt="Mã QR ngân hàng" className="size-28 rounded-lg bg-white object-contain ring-1 ring-line"/>
        {!locked && <div className="grid gap-2">
          <label className={cx(buttonClass('secondary'), 'relative cursor-pointer overflow-hidden')}>Đổi ảnh<input type="file" accept="image/png,image/jpeg" className="absolute inset-0 cursor-pointer opacity-0" onChange={e => { onQr(e.target.files?.[0]); e.target.value = '' }}/></label>
          <Button variant="ghost" onClick={onDropQr}>Xoá</Button>
        </div>}
      </div>
      : <label className={cx('relative grid cursor-pointer justify-items-center gap-1 rounded-card border border-dashed bg-surface-2 px-4 py-5 text-center hover:border-primary hover:bg-primary-transparent', missing.includes('bank_qr') ? 'border-danger/60' : 'border-line-2')}>
        <span className="grid size-9 place-items-center rounded-full bg-surface text-primary ring-1 ring-line"><AppIcon name="upload" size={16}/></span>
        <span className="text-sm font-medium text-ink">Tải ảnh mã QR</span>
        <span className="text-xs font-normal text-ink-3">PNG hoặc JPG, tối đa 2 MB</span>
        <input type="file" accept="image/png,image/jpeg" aria-label="Tải ảnh mã QR" className="absolute inset-0 cursor-pointer opacity-0" onChange={e => { onQr(e.target.files?.[0]); e.target.value = '' }}/>
      </label>}
    </div>
    <datalist id="banks">{banks.map(b => <option key={b} value={b}/>)}</datalist>
  </>
}

/** One PNG/JPG up to 2 MB; the reason when it is not. */
export const qrProblem = (file: File) => !['image/png', 'image/jpeg'].includes(file.type) ? 'Chỉ nhận ảnh PNG hoặc JPG.' : file.size > 2 * 1024 * 1024 ? 'Ảnh tối đa 2 MB.' : ''
