// crm_domain/ads_platform.py — ADR-0094: the ad platform of an order, read once from its Ladipage link.
// Only click identifiers that the platforms add themselves count. `utm_source` is not used: the
// company's links put campaign names there.
import { parse_qs, urlsplit } from '../../../core/src/extra/crm-core-urllib.js'

export const GOOGLE_KEYS = ['gclid', 'gbraid', 'wbraid'] as const
export const FACEBOOK_KEYS = ['fbclid'] as const

export function platform_of(location: unknown): '' | 'google' | 'facebook' {
  let query: Record<string, string[]>
  try {
    query = parse_qs(urlsplit(location ? String(location) : '').query, { max_num_fields: 100 })
  } catch {
    return ''
  }
  const google = GOOGLE_KEYS.some(k => (query[k]?.length ?? 0) > 0)
  const facebook = FACEBOOK_KEYS.some(k => (query[k]?.length ?? 0) > 0)
  if (google === facebook) return '' // neither, or both (unclear): decided by the person's title
  return google ? 'google' : 'facebook'
}
