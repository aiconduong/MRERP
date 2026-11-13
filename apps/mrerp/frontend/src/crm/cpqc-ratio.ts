type Amount = string | number | null | undefined
type Metrics = { ad_cost?: Amount; value?: Amount }

/** Display policy only. Missing source amounts stay missing in the report. */
export function cpqcRatio(data: Metrics, _legacy = false) {
  function scaled(value: Amount): bigint | null {
    if (value == null || !/^\d+(\.\d{1,12})?$/.test(String(value))) return null
    const [whole, fraction = ''] = String(value).split('.')
    return BigInt(whole) * 1000000000000n + BigInt(fraction.padEnd(12, '0'))
  }
  const cost = scaled(data.ad_cost), sales = scaled(data.value)
  if (cost === null || sales === null) return { text: '0,00%', tone: 'pending', level: 'Chưa có đủ số liệu · hiển thị 0,00%', fallback: true }
  if (sales === 0n) return { text: '0,00%', tone: 'blue', level: 'Doanh số bằng 0 · hiển thị 0,00%', fallback: true }
  const points = (cost * 10000n + sales / 2n) / sales
  return {
    text: points === 0n && cost > 0n ? '<0,01%' : `${(points / 100n).toLocaleString('vi-VN')},${String(points % 100n).padStart(2, '0')}%`,
    tone: points <= 3000n ? 'blue' : points <= 3300n ? 'amber' : 'red',
    level: points <= 3000n ? 'Đến 30%' : points <= 3300n ? 'Trên 30% đến 33%' : 'Trên 33%',
    fallback: false,
  }
}
