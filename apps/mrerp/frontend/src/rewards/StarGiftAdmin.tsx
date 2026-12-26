import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { cx, field } from '../ui/tw'
import { Badge, Button, Select } from '../ui/kit'
import { GiftEffect } from './GiftEffect'
import { GiftPic, MOVES, isDrawn, starGifts } from './star-gifts'
import type { GiftKind } from './star-gifts'

const MAX = 300 * 1024

/**
 * User 26/12/2026: the people allowed to manage gifts also make new gifts to give with stars: a name, the number of stars it
 * starts at, a picture, and how it moves (one of the five ways the drawn gifts move). The five drawn gifts stay.
 */
export function StarGiftAdmin({ busy, onAdd, onRemove }: { busy: boolean; onAdd: (form: FormData) => Promise<boolean>; onRemove: (id: string) => Promise<boolean> }) {
  const [name, setName] = useState(''), [stars, setStars] = useState(''), [kind, setKind] = useState<GiftKind>('box'), [file, setFile] = useState<File | null>(null), [shown, setShown] = useState(''), [bad, setBad] = useState('')
  const [play, setPlay] = useState(0), pick = useRef<HTMLInputElement>(null)
  const n = Number(stars) || 0, taken = starGifts.find(g => g.stars === n && !isDrawn(g))
  const choose = (f: File | null) => {
    setBad(''); if (shown) URL.revokeObjectURL(shown)
    if (f && f.size > MAX) { setBad('Hình tối đa 300 KB'); setFile(null); setShown(''); return }
    setFile(f); setShown(f ? URL.createObjectURL(f) : '')
  }
  return <section className="grid gap-4">
    <h3>Quà tặng sao</h3>
    {play > 0 && <GiftEffect amount={play} title="Xem thử" onDone={() => setPlay(0)}/>}
    <ul className="overflow-hidden rounded-ctl border border-line">{starGifts.map(g => <li key={g.id} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-b-0">
      <GiftPic gift={g} size={40} className="shrink-0"/>
      <span className="grid min-w-0 flex-1"><b className="truncate text-sm font-semibold text-ink">{g.name}</b><span className="text-xs text-ink-3 tabular-nums">Từ {g.stars.toLocaleString('vi-VN')} sao · {MOVES[g.kind]}</span></span>
      {isDrawn(g) && <Badge tone="neutral" dot={false}>Có sẵn</Badge>}
      <Button size="xs" variant="ghost" onClick={() => setPlay(g.stars)}>Xem thử</Button>
      {!isDrawn(g) && <Button size="xs" variant="ghost" icon="trash" aria-label={`Xóa ${g.name}`} disabled={busy} className="text-danger!" onClick={() => void onRemove(g.id)}/>}
    </li>)}</ul>
    <form className="grid gap-3 rounded-ctl border border-line bg-surface-2 p-3.5" onSubmit={async (e: FormEvent) => {
      e.preventDefault(); if (!file || !name.trim() || n < 1 || taken) return
      const body = new FormData(); body.set('name', name.trim()); body.set('stars', String(n)); body.set('kind', kind); body.set('picture', file)
      if (await onAdd(body)) { setName(''); setStars(''); choose(null) }
    }}>
      <h4 className="text-[13px] font-semibold text-ink">Thêm quà mới</h4>
      <div className="flex items-start gap-3">
        <button type="button" aria-label="Chọn hình quà" onClick={() => pick.current?.click()} className="grid size-[76px] shrink-0 cursor-pointer place-items-center overflow-hidden rounded-xl! border border-dashed border-line-2 bg-surface text-xs text-ink-3 hover:border-primary">
          {shown ? <img src={shown} alt="" className="size-full object-contain"/> : 'Chọn hình'}</button>
        <input ref={pick} type="file" accept="image/png,image/webp,image/gif" hidden onChange={e => { choose(e.target.files?.[0] ?? null); e.target.value = '' }}/>
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-3 max-sm:grid-cols-1">
          <label className={field.label}>Tên quà<input className={field.input} required maxLength={30} value={name} onChange={e => setName(e.target.value)}/></label>
          <label className={field.label}>Từ bao nhiêu sao<input className={cx(field.input, 'tabular-nums')} required inputMode="numeric" maxLength={5} value={stars} aria-invalid={!!taken || undefined} onChange={e => setStars(e.target.value.replace(/\D/g, '').replace(/^0+/, ''))}/></label>
          <label className={cx(field.label, 'col-span-full')}>Kiểu chuyển động<Select wrapperClassName="w-full" className={field.select} value={kind} onChange={e => setKind(e.target.value as GiftKind)}>{(Object.keys(MOVES) as GiftKind[]).map(k => <option key={k} value={k}>{MOVES[k]}</option>)}</Select></label>
        </div>
      </div>
      {(bad || taken) && <p role="alert" className="text-[13px] text-danger">{bad || `Mốc ${n} sao đã có quà ${taken!.name}`}</p>}
      <div><Button type="submit" variant="primary" size="sm" busy={busy} disabled={busy || !file || !name.trim() || n < 1 || !!taken}>Thêm quà</Button></div>
    </form>
  </section>
}
