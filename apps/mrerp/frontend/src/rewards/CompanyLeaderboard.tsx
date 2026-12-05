import { useState } from 'react'
import { AdsLeaderboard } from './AdsLeaderboard'
import { TestLeaderboard } from './TestLeaderboard'

export function CompanyLeaderboard({ viewer }: { viewer?: string }) {
  const [kind, setKind] = useState('ads')
  // One month for both boards, so switching Ads ↔ Test keeps the month being looked at.
  const [month, setMonth] = useState(() => new Date().toLocaleDateString('sv-SE').slice(0, 7))
  return <div className="rk">
    <header className="rk-head">
      <div><h3>{kind === 'ads' ? 'Ads · Toàn công ty' : 'Test · Toàn công ty'}</h3><p>{kind === 'ads' ? 'Xếp theo doanh số. Top 3 cũng hiện ở Bảng tin.' : 'Xếp theo số mã win đã xác nhận.'}</p></div>
      <div className="rk-head__tools">
        <div className="rk-seg" role="group" aria-label="Loại bảng xếp hạng">
          <button type="button" className={kind === 'ads' ? 'is-on' : ''} aria-pressed={kind === 'ads'} onClick={() => setKind('ads')}>Ads</button>
          <button type="button" className={kind === 'test' ? 'is-on' : ''} aria-pressed={kind === 'test'} onClick={() => setKind('test')}>Test</button>
        </div>
        <label className="rk-field">Tháng<input aria-label="Tháng" type="month" required value={month} onChange={e => setMonth(e.target.value)} /></label>
      </div>
    </header>
    {kind === 'ads' ? <AdsLeaderboard viewer={viewer} month={month} /> : <TestLeaderboard viewer={viewer} month={month} />}
  </div>
}
