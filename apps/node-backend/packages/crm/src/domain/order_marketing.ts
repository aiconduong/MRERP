// crm_domain/order_marketing.py
import { parse_qs, pystrip, urlsplit, urlunsplit } from '../../../core/src/extra/crm-core-urllib.js'

/** Public landing address and explicit campaign only; never expose raw UTM/PII. */
export function marketing_summary(row: Record<string, any>): { campaign_name: string | null; landing_url: string | null } {
  try {
    const raw = row.landing_url
    if (raw !== null && raw !== undefined && raw !== '' && raw !== false && raw !== 0 && typeof raw !== 'string') throw new TypeError('not a string')
    const url = urlsplit(raw || '')
    if (!['https', 'http'].includes(url.scheme) || !url.hostname || url.username || url.password) {
      return { campaign_name: null, landing_url: null }
    }
    const query = parse_qs(url.query, { max_num_fields: 100 })
    const names = [...new Set((query.utm_campaign ?? []).map(n => pystrip(n)).filter(n => n))]
    return {
      campaign_name: names.length === 1 ? names[0] : null,
      landing_url: urlunsplit([url.scheme, url.netloc, url.path, '', '']),
    }
  } catch {
    return { campaign_name: null, landing_url: null }
  }
}
