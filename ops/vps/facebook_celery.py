"""Run the existing CRM collector with only its two Facebook periodic tasks."""
import sys

sys.path.insert(0, '/app')
from crm_config.celery import app

ALLOWED = {'crm_domain.dispatch_collections', 'crm_domain.run_schedules'}
app.conf.update(CELERY_BEAT_SCHEDULE={
    key: value for key, value in app.conf.beat_schedule.items()
    if value['task'] in ALLOWED
})
assert {value['task'] for value in app.conf.beat_schedule.values()} == ALLOWED

if __name__ == '__main__':
    app.start(sys.argv[1:])
