import { useState } from 'react'
import { AdsLeaderboard } from './AdsLeaderboard'
import { TestLeaderboard } from './TestLeaderboard'

export function CompanyLeaderboard() {
  const [kind, setKind] = useState('ads')
  return <>
    <div className="reward-toolbar" role="group" aria-label="Loại bảng xếp hạng">
      <button className={kind === 'ads' ? 'primary-button' : 'secondary-button'} aria-pressed={kind === 'ads'} onClick={() => setKind('ads')}>Ads</button>
      <button className={kind === 'test' ? 'primary-button' : 'secondary-button'} aria-pressed={kind === 'test'} onClick={() => setKind('test')}>Test</button>
    </div>
    {kind === 'ads' ? <AdsLeaderboard /> : <TestLeaderboard />}
  </>
}
