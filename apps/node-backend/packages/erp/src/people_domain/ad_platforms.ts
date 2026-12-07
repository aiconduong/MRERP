// Port of people_domain/ad_platforms.py: advertising platforms of an employee (user-confirmed 18/11/2026).
// Ads staff run exactly one of Facebook or Google. Marketplace staff run Shopee, TikTok or both.
import { validationError } from '@mrerp/core'

export const ORDER = ['facebook', 'google', 'tiktok', 'shopee']
export const LABELS: Record<string, string> = { facebook: 'Facebook', google: 'Google', tiktok: 'TikTok', shopee: 'Shopee' }
export const ALLOWED: string[][] = [[], ['facebook'], ['google'], ['tiktok'], ['shopee'], ['tiktok', 'shopee']]

export function normalize_ad_platforms(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every(v => typeof v === 'string')) throw validationError('Nền tảng không hợp lệ.')
  const rank = (v: string) => (ORDER.includes(v) ? ORDER.indexOf(v) : ORDER.length)
  // sorted() is stable; set() iteration order of unknown values does not matter because they are rejected below.
  const result = [...new Set(value as string[])].sort((a, b) => rank(a) - rank(b))
  const allowed = ALLOWED.some(a => a.length === result.length && a.every((v, i) => v === result[i]))
  if (!allowed || result.length !== value.length) {
    throw validationError('Chọn Facebook hoặc Google; nhân sự sàn chọn TikTok, Shopee hoặc cả hai.')
  }
  return result
}
