// User 04/12/2026: the gear's "Hiệu ứng" switch; a per-browser choice, on (winter) until switched off.
export type Effect = 'winter' | 'off'
export const EFFECT_KEY = 'mrerp-effect'
export function readEffect(): Effect { try { return window.localStorage.getItem(EFFECT_KEY) === 'off' ? 'off' : 'winter' } catch { return 'winter' } }
