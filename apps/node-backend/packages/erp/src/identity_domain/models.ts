// Port of identity_domain/models.py: row shapes of the identity_domain_* tables (schema/erp.sql).
// Django defaults are not in the database; INSERTs fill them (see the *_DEFAULTS constants).

/** identity_domain_identitylink: OneToOne(auth_user), UniqueConstraint(issuer, subject) "identity_unique_subject". */
export interface IdentityLink {
  id: number
  user_id: number
  issuer: string
  subject: string
  /** default 'ready' */
  sync_state: string
  /** default true */
  desired_active: boolean
}

/** identity_domain_identitysession: tokens hold authenticated encryption; never serialized to browser/audit. */
export interface IdentitySession {
  id: string
  user_id: number
  sid: string
  tokens: string
  created_at: string
  last_seen: string
  revoked: boolean
}

/** identity_domain_accountoperation */
export interface AccountOperation {
  id: string
  employee_id: string
  actor_id: number | null
  action: string
  /** default 0 */
  sequence: number
  /** default 'pending' */
  status: string
  error: string
  created_at: string
  updated_at: string
}

/** identity_domain_logoutreceipt */
export interface LogoutReceipt {
  id: number
  jti: string
  created_at: string
}

export const IDENTITY_LINK_DEFAULTS = { sync_state: 'ready', desired_active: true } as const
export const ACCOUNT_OPERATION_DEFAULTS = { sequence: 0, status: 'pending', error: '' } as const

/** AccountOperation "latest first" ordering used everywhere: ('-sequence', '-created_at', '-id'). */
export const LATEST_OPERATION_ORDER = 'sequence DESC, created_at DESC, id DESC'
