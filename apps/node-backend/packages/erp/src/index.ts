// ERP modules registered by services/erp-api, in the order of config/urls.py (same map as config/urls.ts).
// The only difference with config/urls.ts register(app, settings): mock_identity is mounted without settings, so the
// debug switch URL is decided per request (GatedDebugSwitchView answers Django's 404 whenever urls.py would not add it)
// instead of from process.env while the app is built.
import type { App } from '@mrerp/core'
import { register as identity_domain } from './identity_domain/urls.js'
import { CRMContextView, CRMGrantView } from './people_domain/crm_bridge.js'
import { RewardsCRMContextView } from './rewards_domain/crm_context.js'
import { AutomationContextView } from './people_domain/crm_automation.js'
import { ArchivedEmployeeView } from './people_domain/archived_profiles.js'
import { HireSourcesView } from './people_domain/hire_sources.js'
import { register as recruitment_public } from './recruitment_domain/public_urls.js'
import { register as performance_domain } from './performance_domain/urls.js'
import { register as mock_identity } from './mock_identity/urls.js'
import { register as people_domain } from './people_domain/urls.js'
import { register as leave_domain } from './leave_domain/urls.js'
import { register as dashboard_domain } from './dashboard_domain/urls.js'
import { register as feed_domain } from './feed_domain/urls.js'
import { register as task_domain } from './task_domain/urls.js'
import { register as preferences_domain } from './preferences_domain/views.js'
import { register as recruitment_domain } from './recruitment_domain/urls.js'
import { register as documents_domain } from './documents_domain/urls.js'
import { register as rewards_domain } from './rewards_domain/urls.js'
import { register as approval_domain } from './approval_domain/urls.js'
import { register as calendar_domain } from './calendar_domain/urls.js'
import { register as taskboard_domain } from './taskboard_domain/urls.js'
import { register as notes_domain } from './notes_domain/urls.js'
import { register as clock_domain } from './clock_domain/urls.js'
import { register as docs_domain } from './docs_domain/urls.js'
import { register as report_domain } from './report_domain/urls.js'
import { register as feedback_domain } from './feedback_domain/urls.js'
import { register as chat_domain } from './chat_domain/urls.js'
export { erpMiddleware, getActorEmployee, erp } from './platform/identity.js'
export type { ErpConfig, Employee } from './platform/identity.js'

/** The integration views mounted directly by config/urls.py. */
function integrations(app: App): void {
  app.mount('/api/v1/integrations/crm/context/', CRMContextView)
  app.mount('/api/v1/integrations/crm/automation-context/', AutomationContextView)
  app.mount('/api/v1/integrations/crm/rewards-context/', RewardsCRMContextView)
  app.mount('/api/v1/people/access/crm/', CRMGrantView)
  app.mount('/api/v1/people/employees/archived/', ArchivedEmployeeView)
  app.mount('/api/v1/people/employees/hire-sources/', HireSourcesView)
}

// admin/, api/schema/ and api/docs/ are not ported (see TODO-PORT.md).
export const modules: ((app: App) => void)[] = [
  identity_domain, // api/v1/auth/oidc/
  integrations,
  recruitment_public, // api/v1/public/recruitment/
  performance_domain, // api/v1/performance/
  (app) => mock_identity(app), // api/v1/auth/
  people_domain, // api/v1/people/
  leave_domain, // api/v1/leave/
  dashboard_domain, // api/v1/dashboard/
  feed_domain, // api/v1/feed/
  task_domain, // api/v1/tasks/
  preferences_domain, // api/v1/settings/
  recruitment_domain, // api/v1/recruitment/
  documents_domain, // api/v1/documents/
  rewards_domain, // api/v1/rewards/
  approval_domain, // api/v1/approvals/
  calendar_domain, // api/v1/calendar/ (ADR-0145)
  taskboard_domain, // api/v1/taskboard/ (ADR-0145)
  notes_domain, // api/v1/notes/ (ADR-0146)
  clock_domain, // api/v1/attendance-clock/ (ADR-0154)
  docs_domain, // api/v1/docs/ (ADR-0152)
  report_domain, // api/v1/reports/ (ADR-0170)
  feedback_domain, // api/v1/feedback/ (ADR-0177)
  chat_domain, // api/v1/chat/ (ADR-0194)
]
