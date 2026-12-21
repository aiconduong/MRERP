// ADR-0171: the late-fine ladder of a month. Late 1 and 2 are free, late 3 costs 80.000đ, each next one doubles up to
// late 10; from late 11 on each one costs what late 10 costs (user 19/12/2026: "Bằng lần 10"). Pure numbers only.

/** The first month fined: the rule was set in December 2026, earlier months are never fined. */
export const LATE_FINE_START = '2026-12'
const FREE = 2, FIRST = 80_000, TOP = 10
/** What the n-th late day of a month costs. */
export const late_fine_step = (nth: number) => nth <= FREE ? 0 : FIRST * 2 ** (Math.min(nth, TOP) - FREE - 1)
export const LADDER = Array.from({ length: TOP - FREE }, (_, k) => ({ nth: FREE + 1 + k, fine: late_fine_step(FREE + 1 + k) }))
/** The whole fine of a month with `late` late days. */
export function fine_for(late: number): number {
  let sum = 0
  for (let nth = FREE + 1; nth <= late; nth++) sum += late_fine_step(nth)
  return sum
}
