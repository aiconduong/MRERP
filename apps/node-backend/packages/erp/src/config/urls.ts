// Port of config/urls.py: the full ERP URL map, in the same order. Each domain's register(app) mounts its full
// Django paths (prefix included). Fastify matches routes by specificity, so the order only documents urls.py.
// Not ported: "admin/" (Django admin) and "api/schema/" + "api/docs/" (drf_spectacular); see TODO-PORT.md.
import type { App } from '@mrerp/core'
import { type ErpSettings, settings as runtimeSettings } from './settings.js'
import { register as identity_domain } from '../identity_domain/urls.js'
import { CheckView, TokenView } from '../identity_domain/sso.js'
import { CRMContextView, CRMGrantView } from '../people_domain/crm_bridge.js'
import { RewardsCRMContextView } from '../rewards_domain/crm_context.js'
import { AutomationContextView } from '../people_domain/crm_automation.js'
import { ArchivedEmployeeView } from '../people_domain/archived_profiles.js'
import { HireSourcesView } from '../people_domain/hire_sources.js'
import { register as recruitment_public } from '../recruitment_domain/public_urls.js'
import { register as performance_domain } from '../performance_domain/urls.js'
import { register as mock_identity } from '../mock_identity/urls.js'
import { register as people_domain } from '../people_domain/urls.js'
import { register as leave_domain } from '../leave_domain/urls.js'
import { register as dashboard_domain } from '../dashboard_domain/urls.js'
import { register as feed_domain } from '../feed_domain/urls.js'
import { register as task_domain } from '../task_domain/urls.js'
import { register as preferences_domain } from '../preferences_domain/views.js'
import { register as push_domain } from '../push_domain/views.js'
import { register as recruitment_domain } from '../recruitment_domain/urls.js'
import { register as documents_domain } from '../documents_domain/urls.js'
import { register as rewards_domain } from '../rewards_domain/urls.js'
import { register as approval_domain } from '../approval_domain/urls.js'
import { register as calendar_domain } from '../calendar_domain/urls.js'
import { register as taskboard_domain } from '../taskboard_domain/urls.js'
import { register as notes_domain } from '../notes_domain/urls.js'
import { register as clock_domain } from '../clock_domain/urls.js'
import { register as docs_domain } from '../docs_domain/urls.js'
import { register as report_domain } from '../report_domain/urls.js'
import { register as feedback_domain } from '../feedback_domain/urls.js'
import { register as chat_domain } from '../chat_domain/urls.js'
import { register as payroll_domain } from '../payroll_domain/urls.js'

/** urlpatterns. s: the process settings (mock_identity decides at build time whether debug/switch/ exists). */
export function register(app: App, s?: ErpSettings): void {
  const conf = s ?? runtimeSettings()
  identity_domain(app) // api/v1/auth/oidc/
  app.mount('/api/v1/integrations/crm/context/', CRMContextView)
  app.mount('/api/v1/integrations/crm/automation-context/', AutomationContextView)
  app.mount('/api/v1/integrations/crm/rewards-context/', RewardsCRMContextView)
  app.mount('/api/v1/integrations/sso/token/', TokenView)
  app.mount('/api/v1/integrations/sso/check/', CheckView)
  app.mount('/api/v1/people/access/crm/', CRMGrantView)
  app.mount('/api/v1/people/employees/archived/', ArchivedEmployeeView)
  app.mount('/api/v1/people/employees/hire-sources/', HireSourcesView)
  recruitment_public(app) // api/v1/public/recruitment/
  performance_domain(app) // api/v1/performance/
  // admin/ , api/schema/ , api/docs/ : not ported.
  mock_identity(app, conf) // api/v1/auth/
  people_domain(app) // api/v1/people/
  leave_domain(app) // api/v1/leave/
  dashboard_domain(app) // api/v1/dashboard/
  feed_domain(app) // api/v1/feed/
  task_domain(app) // api/v1/tasks/
  preferences_domain(app) // api/v1/settings/
  push_domain(app) // api/v1/settings/me/push/ (ADR-0184)
  recruitment_domain(app) // api/v1/recruitment/
  documents_domain(app) // api/v1/documents/
  rewards_domain(app) // api/v1/rewards/
  approval_domain(app) // api/v1/approvals/
  calendar_domain(app) // api/v1/calendar/ (ADR-0145)
  taskboard_domain(app) // api/v1/taskboard/ (ADR-0145)
  notes_domain(app) // api/v1/notes/ (ADR-0146)
  clock_domain(app) // api/v1/attendance-clock/ (ADR-0154)
  docs_domain(app) // api/v1/docs/ (ADR-0152)
  report_domain(app) // api/v1/reports/ (ADR-0170)
  feedback_domain(app) // api/v1/feedback/ (ADR-0177)
  chat_domain(app) // api/v1/chat/ (ADR-0194)
  payroll_domain(app) // api/v1/payroll/ (ADR-0183)
}

/** The same map as a list of module registrations (for createApp callers that take register functions). */
export const urlpatterns = (s?: ErpSettings): ((app: App) => void)[] => [(app: App) => register(app, s)]
