// Port of crm_domain/management/commands/project_webcake_orders.py.
// Attach pre-policy accepted receipts to Orders without reevaluating their money.
import { atomic, currentDb } from '@mrerp/core'
import { type CommandOutput, outputWrapper } from '../../../../../core/src/extra/crm-webcake-a-command.js'
import { pyGet, pyTruthy } from '../../../../../core/src/extra/crm-webcake-a-py.js'
import { save } from '../../models.js'
import { lock } from '../../webcake_blacklist.js'
import { identity, project } from '../../webcake_review.js'
import { authorize } from '../../webcake_sync.js'

export const help = ''

export interface Options {
  stdout?: CommandOutput
}

export async function handle({ stdout }: Options = {}): Promise<void> {
  const out = outputWrapper(stdout)
  const { config } = await import('../../webcake_test.js' as string)
  const { page_configs } = await import('../../webcake_webhook.js' as string)
  let count = 0
  for (const c of await page_configs(await config())) {
    const ctx = await authorize(c)
    const pks = (await currentDb().query<{ id: number }>(
      `SELECT r.id FROM crm_domain_webcakereportorder r JOIN crm_domain_webcakereportbinding b ON b.id = r.binding_id
        WHERE b.organization_id = $1 AND b.page_id = $2::uuid AND r.state = 'accepted'`,
      [c.organization_id, c.report_binding.page_id])).rows.map(r => r.id)
    for (const pk of pks) {
      await atomic(async () => {
        const db = currentDb()
        await lock('projection:' + String(pk))
        const r = (await db.query<any>('SELECT * FROM crm_domain_webcakereportorder WHERE id = $1 FOR UPDATE', [pk])).rows[0]
        if (!r) throw Object.assign(new Error('WebcakeReportOrder.DoesNotExist'), { name: 'DoesNotExist' })
        r.source = (await db.query<any>('SELECT * FROM crm_domain_webcakesourceorder WHERE id = $1', [r.source_id])).rows[0]
        r.binding = (await db.query<any>('SELECT * FROM crm_domain_webcakereportbinding WHERE id = $1', [r.binding_id])).rows[0]
        const d = r.source.details
        const inbox = (await db.query<any>(
          'SELECT * FROM crm_domain_webcakewebhookinbox WHERE organization_id = $1 AND page_id = $2::uuid AND display_id = $3 ORDER BY uuid LIMIT 1',
          [c.organization_id, c.report_binding.page_id, r.source.display_id])).rows[0]
        if (inbox) {
          const ident = identity(c, inbox.payload)
          Object.assign(inbox, ident)
          inbox.team_uuid = r.binding.team_uuid; inbox.employee_uuid = r.binding.employee_uuid
          // No reevaluation or state/price change of pre-policy decisions.
          await save('WebcakeWebhookInbox', inbox)
        }
        if (!pyTruthy(pyGet(d, 'location'))) {
          d.location = c.location; r.source.details = d
          await save('WebcakeSourceOrder', r.source, { update_fields: ['details'] })
        }
        if (!r.order_id) {
          await project(r, ctx, pyGet(c, 'product', ''), c.location)
          count += 1
        }
      })
    }
  }
  out.write(`Projected ${count} accepted orders; no revenue change.`)
}
