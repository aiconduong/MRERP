// User 04/12/2026: the gear's "Hiệu ứng" switch; a per-browser choice, on (winter) until switched off.
// User 16/12/2026: a second season, spring (falling cherry petals); one season at a time.
export type Effect = 'winter' | 'spring' | 'off'
export const EFFECT_KEY = 'mrerp-effect'
export function readEffect(): Effect { try { const v = window.localStorage.getItem(EFFECT_KEY); return v === 'off' || v === 'spring' ? v : 'winter' } catch { return 'winter' } }
