// User 16/12/2026 ("sửa cả hệ thống như thế này", bộ giao diện bàn giao): the gear chooses a look (Basic = the look
// before that day, Invenza, Nexora), a colour and light / dark / follow the system. A per-browser choice kept in
// localStorage; the CSS reads html[data-ui], html[data-palette] and html[data-theme] (theme/skins.css).
import { useSyncExternalStore } from 'react'

export type Ui = 'basic' | 'inv' | 'nex'
export type Palette = 'goc' | 'vd' | 'bien'
export type Mode = 'light' | 'dark' | 'system'
export type Theme = 'light' | 'dark'
type State = { ui: Ui; palette: Palette; mode: Mode; theme: Theme }

const UIS: Ui[] = ['basic', 'inv', 'nex'], PALETTES: Palette[] = ['goc', 'vd', 'bien'], MODES: Mode[] = ['light', 'dark', 'system']
const read = (key: string) => { try { return window.localStorage.getItem(key) } catch { return null } }
const write = (key: string, value: string) => { try { window.localStorage.setItem(key, value) } catch { /* this page only */ } }
const pick = <T extends string>(value: string | null, allowed: T[], fallback: T) => allowed.includes(value as T) ? value as T : fallback
const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null
const resolve = (mode: Mode): Theme => mode === 'system' ? (media?.matches ? 'dark' : 'light') : mode

// Before 16/12 only "mrerp-theme" (light/dark) existed; it still seeds the mode.
const initialMode = pick<Mode>(read('mrerp-mode') ?? read('mrerp-theme'), MODES, 'light')
let state: State = { ui: pick(read('mrerp-ui'), UIS, 'basic'), palette: pick(read('mrerp-palette'), PALETTES, 'goc'), mode: initialMode, theme: resolve(initialMode) }
const listeners = new Set<() => void>()

function apply() {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.ui = state.ui
  root.dataset.palette = state.palette
  root.dataset.theme = state.theme
  root.style.colorScheme = state.theme
}
function set(next: Partial<State>) {
  const merged = { ...state, ...next }
  state = { ...merged, theme: resolve(merged.mode) }
  write('mrerp-ui', state.ui); write('mrerp-palette', state.palette); write('mrerp-mode', state.mode); write('mrerp-theme', state.theme)
  apply()
  listeners.forEach(listener => listener())
}
media?.addEventListener?.('change', () => { if (state.mode === 'system') set({}) })
apply()

export const setUi = (ui: Ui) => set({ ui })
export const setPalette = (palette: Palette) => set({ palette })
export const setMode = (mode: Mode) => set({ mode })
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function useAppearance() { return useSyncExternalStore(subscribe, () => state, () => state) }

/** The choices the gear lists; swatches are the three colours each look shows in the picker. */
export const UI_CHOICES: { value: Ui; label: string; swatch: [string, string, string] }[] = [
  { value: 'basic', label: 'Basic', swatch: ['#0F766E', '#1E293B', '#F3F5F8'] },
  { value: 'inv', label: 'Invenza', swatch: ['#1E9E63', '#FFFFFF', '#F7F9FB'] },
  { value: 'nex', label: 'Nexora', swatch: ['#18181B', '#FFFFFF', '#FAFAFA'] },
]
export const MODE_CHOICES: { value: Mode; label: string }[] = [{ value: 'light', label: 'Sáng' }, { value: 'dark', label: 'Tối' }, { value: 'system', label: 'Theo hệ thống' }]
export const PALETTE_CHOICES: { value: Palette; label: string; swatch: [string, string] }[] = [
  { value: 'goc', label: 'Màu gốc', swatch: ['', ''] },
  { value: 'vd', label: 'Vàng đen', swatch: ['#FEC90A', '#231F20'] },
  { value: 'bien', label: 'Xanh biển', swatch: ['#2563EB', '#0F172A'] },
]
