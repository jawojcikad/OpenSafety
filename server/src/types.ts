import type { MembershipRole } from './db/schema'
import type { TenantContext } from './lib/tenancy'

/** The authenticated principal attached to every protected request. */
export interface AuthUser {
  id: string
  email: string
  name: string
  /** Effective role *in the current instance* (from the membership). */
  role: MembershipRole
  avatarHue: number
  jobTitle: string | null
  /** Resolved from the membership role or a custom role. */
  permissions: string[]
  membershipId: string
  isPlatformAdmin: boolean
  locale: string
  timezone: string
}

export type AppEnv = {
  Variables: {
    user: AuthUser
    /** The instance this request is scoped to. */
    org: TenantContext
    /** How the tenant was determined — useful for debugging and audits. */
    orgSource: 'header' | 'hostname' | 'session' | 'membership' | 'default'
    requestId: string
    /** Set when the caller authenticated with an API token, not a session. */
    tokenAuth?: boolean
    /** Whether the current session has satisfied MFA (true for verified sessions and API tokens). */
    mfaVerified?: boolean
  }
}
