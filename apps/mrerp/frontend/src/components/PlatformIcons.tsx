/** Advertising platform marks for an employee (from the ERP people profile). */
export type AdPlatform = 'facebook' | 'google' | 'tiktok' | 'shopee'
export const PLATFORM_LABELS: Record<AdPlatform, string> = { facebook: 'Facebook', google: 'Google', tiktok: 'TikTok', shopee: 'Shopee' }
// ERP positions name the platform (ADR-0084). The legacy label still counts as Ads but has no icon.
const TITLE_PLATFORM: Record<string, AdPlatform> = { 'Ads Facebook': 'facebook', 'Ads Google': 'google', 'Ads TikTok': 'tiktok', 'Ads Shopee': 'shopee' }
export const isAdsTitle = (title?: string | null) => !!title && (title in TITLE_PLATFORM || title === 'Nhân sự chạy Ads')
export const platformsForTitle = (title?: string | null): AdPlatform[] => title && TITLE_PLATFORM[title] ? [TITLE_PLATFORM[title]] : []
export const MARKET_LABELS: Record<string, string> = { PH: 'Philippines', TH: 'Thái Lan', MY: 'Malaysia' }

function Mark({ platform, size }: { platform: AdPlatform; size: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', role: 'img', 'aria-label': PLATFORM_LABELS[platform] }
  if (platform === 'facebook') return <svg {...common}><circle cx="12" cy="12" r="12" fill="#1877F2"/><path d="M13.4 19.5v-6h2l.3-2.4h-2.3V9.6c0-.7.2-1.2 1.2-1.2h1.2V6.3a16 16 0 0 0-1.8-.1c-1.8 0-3 1.1-3 3.1v1.8H9v2.4h2v6z" fill="#fff"/></svg>
  if (platform === 'google') return <svg {...common}><circle cx="12" cy="12" r="12" fill="#fff"/><path d="M19.6 12.2c0-.6 0-1.1-.1-1.6H12v3h4.3a3.7 3.7 0 0 1-1.6 2.4v2h2.6c1.5-1.4 2.3-3.4 2.3-5.8z" fill="#4285F4"/><path d="M12 20c2.2 0 4-.7 5.3-1.9l-2.6-2a4.8 4.8 0 0 1-7.2-2.5H4.8v2.1A8 8 0 0 0 12 20z" fill="#34A853"/><path d="M7.5 13.6a4.8 4.8 0 0 1 0-3.1V8.4H4.8a8 8 0 0 0 0 7.3z" fill="#FBBC05"/><path d="M12 7.2c1.2 0 2.3.4 3.2 1.2l2.4-2.4A8 8 0 0 0 4.8 8.4l2.7 2.1A4.8 4.8 0 0 1 12 7.2z" fill="#EA4335"/></svg>
  if (platform === 'tiktok') return <svg {...common}><rect width="24" height="24" rx="6" fill="#111"/><path d="M15.6 5.5c.3 1.6 1.4 2.7 3 2.9v2.3a5.4 5.4 0 0 1-3-1v4.6a4.3 4.3 0 1 1-3.7-4.3v2.4a2 2 0 1 0 1.4 1.9V5.5z" fill="#25F4EE" transform="translate(-.6 -.4)"/><path d="M15.6 5.5c.3 1.6 1.4 2.7 3 2.9v2.3a5.4 5.4 0 0 1-3-1v4.6a4.3 4.3 0 1 1-3.7-4.3v2.4a2 2 0 1 0 1.4 1.9V5.5z" fill="#FE2C55" transform="translate(.6 .4)"/><path d="M15.6 5.5c.3 1.6 1.4 2.7 3 2.9v2.3a5.4 5.4 0 0 1-3-1v4.6a4.3 4.3 0 1 1-3.7-4.3v2.4a2 2 0 1 0 1.4 1.9V5.5z" fill="#fff"/></svg>
  return <svg {...common}><rect width="24" height="24" rx="6" fill="#EE4D2D"/><path d="M7 9h10l-.8 9.2a1 1 0 0 1-1 .8H8.8a1 1 0 0 1-1-.8zm2.6 0V8a2.4 2.4 0 0 1 4.8 0v1" fill="none" stroke="#fff" strokeWidth="1.5" strokeLinejoin="round"/><path d="M13.6 12.1c-.4-.4-1-.6-1.6-.6-.8 0-1.4.4-1.4 1 0 1.3 3 .8 3 2.2 0 .7-.7 1.1-1.6 1.1-.7 0-1.3-.2-1.7-.7" fill="none" stroke="#fff" strokeWidth="1.1" strokeLinecap="round"/></svg>
}

/** Connection sources (ADR-0090): the four ad platforms plus Webcake for sales. */
export type SourceKind = AdPlatform | 'webcake' | 'ladipage'
export const SOURCE_LABELS: Record<SourceKind, string> = { ...PLATFORM_LABELS, webcake: 'Webcake', ladipage: 'LadiPage' }
export function SourceLogo({ kind, size = 36 }: { kind: SourceKind; size?: number }) {
  if (kind === 'webcake') return <svg width={size} height={size} viewBox="0 0 24 24" role="img" aria-label="Webcake"><rect width="24" height="24" rx="6" fill="#2D6CDF"/><path d="M5 8l2.4 8.5L10 10.2l2 6.3 2-6.3 2.6 6.3L19 8" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
  // ADR-0109: a plain mark for LadiPage landing pages (not the vendor's logo).
  if (kind === 'ladipage') return <svg width={size} height={size} viewBox="0 0 24 24" role="img" aria-label="LadiPage"><rect width="24" height="24" rx="6" fill="#F26522"/><path d="M8.5 6.5v11h7" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/></svg>
  return <Mark platform={kind} size={size}/>
}

export function PlatformIcons({ platforms, size = 18 }: { platforms?: string[] | null; size?: number }) {
  const known = (platforms ?? []).filter((p): p is AdPlatform => p in PLATFORM_LABELS)
  if (!known.length) return null
  return <span className="platform-icons" title={known.map(p => PLATFORM_LABELS[p]).join(' + ')} style={{ display: 'inline-flex', gap: 3, alignItems: 'center' }}>{known.map(p => <Mark key={p} platform={p} size={size}/>)}</span>
}
