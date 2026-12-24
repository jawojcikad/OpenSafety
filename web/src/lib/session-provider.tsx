import { useEffect, useMemo, useState } from 'react'
import { api, ApiError } from './api'
import { clearOfflineData } from './offline'
import { queryClient } from './query'
import { SessionContext, type LoginResult, type SessionValue } from './session'
import { forgetTenant } from './tenant'
import type { AuthUser, Permissions } from './types'
const noPermissions: Permissions = {
  manageUsers: false,
  manageTemplates: false,
  manageSites: false,
  verifyActions: false,
}

/**
 * Owns the authenticated session. On mount it asks the API who we are; a 401
 * simply means "show the login screen" (the API already tried a silent refresh
 * before surfacing that error).
 */
export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [permissions, setPermissions] = useState<Permissions>(noPermissions)
  const [status, setStatus] = useState<SessionValue['status']>('loading')
  const [needsBootstrap, setNeedsBootstrap] = useState(false)

  const bootstrap = async () => {
    setStatus('loading')
    try {
      const data = await api.get<{ user: AuthUser; permissions: Permissions }>('/api/auth/me')
      setUser(data.user)
      setPermissions(data.permissions)
      setNeedsBootstrap(false)
      setStatus('authenticated')
    } catch (error) {
      if (error instanceof ApiError && error.isAuth) {
        setUser(null)
        setStatus('anonymous')
        const server = await api
          .get<{ needsBootstrap: boolean }>('/api/auth/status', { retryOn401: false })
          .catch(() => ({ needsBootstrap: false }))
        setNeedsBootstrap(server.needsBootstrap)
      } else {
        // Server unreachable — keep the shell usable in offline mode.
        setUser(null)
        setStatus('anonymous')
      }
    }
  }

  useEffect(() => {
    void bootstrap()
  }, [])

  const value = useMemo<SessionValue>(
    () => ({
      user,
      permissions,
      status,
      needsBootstrap,
      isAdmin: user?.role === 'admin',
      canManageTemplates: permissions.manageTemplates,
      canManageSites: permissions.manageSites,
      canVerify: permissions.verifyActions,
      hasPermission: (permission: string) => {
        const granted = user?.permissions
        if (granted && granted.length > 0) {
          return granted.includes('*') || granted.includes(permission)
        }
        return user?.role === 'admin'
      },
      login: async (email: string, password: string): Promise<LoginResult> => {
        // Drop any stale tenant selection from a previous user before signing in.
        forgetTenant()
        const data = await api.post<{
          user: AuthUser
          mfaRequired?: boolean
          mfaEnrolled?: boolean
          mfaVerified?: boolean
        }>('/api/auth/login', { email, password })
        const result: LoginResult = {
          mfaRequired: Boolean(data.mfaRequired),
          mfaEnrolled: Boolean(data.mfaEnrolled),
          mfaVerified: data.mfaVerified ?? !data.mfaRequired,
        }
        setUser(data.user)
        setStatus('authenticated')
        await bootstrap()
        return result
      },
      bootstrapAdmin: async (name: string, email: string, password: string) => {
        forgetTenant()
        const data = await api.post<{ user: AuthUser }>('/api/auth/bootstrap', { name, email, password })
        setUser(data.user)
        setNeedsBootstrap(false)
        setStatus('authenticated')
        await bootstrap()
      },
      logout: async () => {
        await api.post('/api/auth/logout').catch(() => undefined)
        forgetTenant()
        queryClient.clear()
        await clearOfflineData()
        setUser(null)
        setPermissions(noPermissions)
        setStatus('anonymous')
      },
      refresh: bootstrap,
    }),
    [user, permissions, status, needsBootstrap],
  )

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}
