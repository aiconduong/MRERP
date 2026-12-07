import { describe, expect, it } from 'vitest'
import { CRM_TASKS, ERP_TASKS } from './registry.js'
import { CRM_TIMEZONE, ERP_TIMEZONE, crmBeatSchedule, crmProdBeatSchedule, crontabPattern, erpBeatSchedule, repeatFor, schedulerSpecs } from './schedules.js'

describe('CRM beat (crm_config/settings.py, posfix-20261204)', () => {
  it('maps every CELERY_BEAT_SCHEDULE entry to a scheduler with the same interval', () => {
    expect(schedulerSpecs(crmBeatSchedule({ CRM_ENV: 'test' }), CRM_TIMEZONE)).toEqual([
      { id: 'crm-source-retention', task: 'crm_domain.purge_sources', args: [], repeat: { every: 86_400_000 } },
      { id: 'crm-continue-insights', task: 'crm_domain.dispatch_collections', args: [], repeat: { every: 10_000 } },
      { id: 'crm-daily-schedules', task: 'crm_domain.run_schedules', args: [], repeat: { every: 60_000 } },
      { id: 'crm-webcake-inbox', task: 'crm_domain.process_webcake_receipts', args: [], repeat: { every: 15_000 } },
      { id: 'crm-api-quota', task: 'crm_domain.sample_api_quota', args: [], repeat: { every: 60_000 } },
    ])
  })

  it('schedules only registered tasks', () => {
    for (const entry of Object.values(crmBeatSchedule({ CRM_ENV: 'test' }))) expect(CRM_TASKS[entry.task]).toBeTypeOf('function')
  })

  it('uses the CRM timezone', () => expect(CRM_TIMEZONE).toBe('Asia/Ho_Chi_Minh'))

  it('prod crm-beat keeps the two tasks of ops/vps/facebook_celery.py plus the ADR-0144 quota sample', () => {
    expect(schedulerSpecs(crmProdBeatSchedule({ CRM_ENV: 'test' }), CRM_TIMEZONE)).toEqual([
      { id: 'crm-continue-insights', task: 'crm_domain.dispatch_collections', args: [], repeat: { every: 10_000 } },
      { id: 'crm-daily-schedules', task: 'crm_domain.run_schedules', args: [], repeat: { every: 60_000 } },
      { id: 'crm-api-quota', task: 'crm_domain.sample_api_quota', args: [], repeat: { every: 60_000 } },
    ])
  })
})

describe('ERP beat (config/settings.py, winter-20261204)', () => {
  const minutes = (n: number) => n * 60_000

  it('keeps identity-retry-locks outside native identity mode', () => {
    expect(schedulerSpecs(erpBeatSchedule({ MRERP_IDENTITY_MODE: 'mock' }), ERP_TIMEZONE).map(s => [s.id, s.task, s.repeat.every])).toEqual([
      ['identity-retry-locks', 'identity_domain.retry_locks', minutes(1)],
      ['task-recurrence-every-minute', 'task_domain.process_recurrences', minutes(1)],
      ['dashboard-deadline-notifications', 'dashboard_domain.emit_deadline_notifications', minutes(15)],
      ['retention-purge-daily', 'dashboard_domain.purge_expired_data', minutes(1440)],
      ['phase-3-retention-daily', 'recruitment_domain.anonymize_expired_candidates', minutes(1440)],
      ['documents-retention-daily', 'documents_domain.purge_expired_documents', minutes(1440)],
      ['approval-reminders', 'approval_domain.emit_reminders', minutes(5)],
      ['attendance-source-retention-daily', 'leave_domain.purge_expired_sources', minutes(1440)],
    ])
  })

  it('drops identity-retry-locks in native mode and adds ranking sync when enabled', () => {
    const ids = schedulerSpecs(erpBeatSchedule({ MRERP_IDENTITY_MODE: 'native', MRERP_RANKING_SYNC_ENABLED: 'true' }), ERP_TIMEZONE)
    expect(ids.map(s => s.id)).not.toContain('identity-retry-locks')
    expect(ids.at(-1)).toEqual({ id: 'rewards-ranking-sync', task: 'rewards_domain.sync_rankings', args: [], repeat: { every: 30_000 } })
  })

  it('schedules only registered tasks', () => {
    const all = { ...erpBeatSchedule({ MRERP_IDENTITY_MODE: 'mock', MRERP_RANKING_SYNC_ENABLED: 'true' }) }
    for (const entry of Object.values(all)) expect(ERP_TASKS[entry.task]).toBeTypeOf('function')
  })

  it('uses the ERP timezone', () => expect(ERP_TIMEZONE).toBe('Asia/Bangkok'))
})

describe('repeatFor', () => {
  it('turns a crontab into a pattern in the product timezone', () => {
    expect(crontabPattern({ minute: '0', hour: '3' })).toBe('0 3 * * *')
    expect(repeatFor({ task: 'x', schedule: { minute: '*/5', day_of_week: 'mon-fri' } }, CRM_TIMEZONE)).toEqual({ pattern: '*/5 * * * mon-fri', tz: 'Asia/Ho_Chi_Minh' })
  })

  it('keeps sub-second intervals and refuses non-positive ones', () => {
    expect(repeatFor({ task: 'x', schedule: 2.5 }, ERP_TIMEZONE)).toEqual({ every: 2500 })
    expect(() => repeatFor({ task: 'x', schedule: 0 }, ERP_TIMEZONE)).toThrow()
  })
})
