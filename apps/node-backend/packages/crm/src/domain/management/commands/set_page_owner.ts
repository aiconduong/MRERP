// ADR-0148 (user 09/12/2026): set, change or remove the holder of a Team's landing page (or whole domain) until the
// "Page theo nhân sự" screen of ADR-0139 exists. The holder must work in the Team now (ERP). Audited.
// Dry run by default; --commit writes.
import { atomic } from '@mrerp/core'
import { CommandError, type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { pyStr, pyUUID } from '../../../../../core/src/extra/crm-webcake-a-py.js'

export const help = 'Set the holder of a landing page (ADR-0148); dry run unless --commit.'

export interface Options {
  team: string
  page: string
  /** ERP employee UUID, or '' to remove the holder */
  employee: string
  actor: string
  reason: string
  commit?: boolean
  stdout?: CommandOutput
  /** Test hook: the ERP context of the Team. */
  ctx?: any
}

export async function handle(o: Options): Promise<void> {
  const stdout = outputWrapper(o.stdout)
  let team: string, actor: string, employee: string | null
  try {
    team = pyUUID(o.team); actor = pyUUID(o.actor)
    employee = o.employee ? pyUUID(o.employee) : null
  } catch {
    throw new CommandError('UUID không hợp lệ.')
  }
  const { page_key, set_holder } = await import('../../page_owner.js')
  const key = page_key(o.page)
  if (!key || !key.includes('.')) throw new CommandError('Page không hợp lệ.')
  if (!o.reason?.trim()) throw new CommandError('Thiếu lý do.')
  if (employee) {
    let ctx = o.ctx
    if (!ctx) {
      const { team_actors, team_automation } = await import('../../automation_context.js')
      ctx = await team_automation((await team_actors(team))[0] ?? actor, team)
    }
    const person = (ctx?.employees ?? []).find((e: any) => pyStr(e.uuid) === employee && pyStr(e.team_uuid ?? null) === team)
    if (!person) throw new CommandError('Người giữ page phải đang làm việc trong Team theo ERP.')
    stdout.write(`Page ${key} → ${person.name}` + (o.commit ? '' : ' (chạy thử, chưa ghi gì)'))
  } else stdout.write(`Bỏ người giữ page ${key}` + (o.commit ? '' : ' (chạy thử, chưa ghi gì)'))
  if (!o.commit) return
  await atomic(() => set_holder(team, key, employee, actor, o.reason.trim()))
  stdout.write('Đã ghi.')
}
