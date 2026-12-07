// Port of config/celery.py: Celery("mrerp") configured from settings (CELERY_* namespace) with tasks
// autodiscovered per app. The Node worker (BullMQ) and its task registry are owned by the workers port; this module
// only exposes the app name, the broker URL and the beat schedule from config/settings.
import { type Env, load_settings } from './settings.js'

export const app_name = 'mrerp'

export function celery_config(env: Env = process.env) {
  const s = load_settings(env, { validate: false })
  return {
    name: app_name,
    broker_url: s.CELERY_BROKER_URL,
    result_backend: null,
    task_ignore_result: s.CELERY_TASK_IGNORE_RESULT,
    broker_connection_retry_on_startup: true,
    beat_schedule: s.CELERY_BEAT_SCHEDULE,
  }
}
