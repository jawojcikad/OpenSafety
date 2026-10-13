import { useEffect, useMemo, useState } from 'react'
import { api, ApiError } from './api'
import { SessionContext, type SessionValue } from './session'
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
      login: async (email: string, password: string) => {
        const data = await api.post<{ user: AuthUser }>('/api/auth/login', { email, password })
        setUser(data.user)
        setStatus('authenticated')
        await bootstrap()
      },
      logout: async () => {
        await api.post('/api/auth/logout').catch(() => undefined)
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
