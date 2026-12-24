import { createContext, useContext } from 'react'
import type { AuthUser, Permissions } from './types'

export interface LoginResult {
  mfaRequired: boolean
  mfaEnrolled: boolean
  mfaVerified: boolean
}

export interface SessionValue {
  user: AuthUser | null
  permissions: Permissions
  status: 'loading' | 'authenticated' | 'anonymous'
  login: (email: string, password: string) => Promise<LoginResult>
  bootstrapAdmin: (name: string, email: string, password: string) => Promise<void>
  logout: () => Promise<void>
  refresh: () => Promise<void>
  needsBootstrap: boolean
  isAdmin: boolean
  canManageTemplates: boolean
  canManageSites: boolean
  canVerify: boolean
  hasPermission: (permission: string) => boolean
}

const noPermissions: Permissions = {
  manageUsers: false,
  manageTemplates: false,
  manageSites: false,
  verifyActions: false,
}

export const SessionContext = createContext<SessionValue>({
  user: null,
  permissions: noPermissions,
  status: 'loading',
  login: async () => ({ mfaRequired: false, mfaEnrolled: false, mfaVerified: true }),
  bootstrapAdmin: async () => {},
  logout: async () => {},
  refresh: async () => {},
  needsBootstrap: false,
  isAdmin: false,
  canManageTemplates: false,
  canManageSites: false,
  canVerify: false,
  hasPermission: () => false,
})

export function useSession(): SessionValue {
  return useContext(SessionContext)
}
