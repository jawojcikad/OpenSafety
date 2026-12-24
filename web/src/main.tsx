import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { registerSW } from 'virtual:pwa-register'
import { AppShell } from './components/shell'
import { LoadingBlock, ToastProvider } from './components/ui'
import { SessionProvider } from './lib/session-provider'
import { LocaleProvider } from './lib/i18n'
import { useSession } from './lib/session'
import { queryClient } from './lib/query'
import { flushOutbox } from './lib/offline'
import './styles.css'

const LoginPage = lazy(() => import('./routes/login'))
const DashboardPage = lazy(() => import('./routes/dashboard'))
const InspectionsPage = lazy(() => import('./routes/inspections'))
const InspectionRunPage = lazy(() => import('./routes/inspection-run'))
const InspectionReportPage = lazy(() => import('./routes/inspection-report'))
const IssuesPage = lazy(() => import('./routes/issues'))
const TemplatesPage = lazy(() => import('./routes/templates'))
const SitesPage = lazy(() => import('./routes/sites'))
const TeamPage = lazy(() => import('./routes/team'))
const AuditPage = lazy(() => import('./routes/audit'))
const InstanceSettingsPage = lazy(() => import('./routes/instance-settings'))
const PlatformPage = lazy(() => import('./routes/platform'))
const SecurityPage = lazy(() => import('./routes/security'))

/**
 * Gates the app behind the session and flushes any queued work on boot.
 *
 * `platformAdminOnly` is separate from `adminOnly` on purpose: an operator of the
 * control plane is not necessarily an administrator of any one instance, so the
 * fleet console cannot be gated on the instance role.
 */
function Protected({
  children,
  adminOnly = false,
  managerOnly = false,
  platformAdminOnly = false,
}: {
  children: React.ReactNode
  adminOnly?: boolean
  managerOnly?: boolean
  platformAdminOnly?: boolean
}) {
  const { status, user } = useSession()
  const location = useLocation()

  if (status === 'loading') {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <LoadingBlock label="Starting OpenSafety…" />
      </div>
    )
  }

  if (status === 'anonymous') {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />
  }

  if (adminOnly && user?.role !== 'admin') {
    return <Navigate to="/" replace />
  }
  if (managerOnly && user?.role !== 'admin' && user?.role !== 'manager') {
    return <Navigate to="/" replace />
  }
  if (platformAdminOnly && !user?.isPlatformAdmin) {
    return <Navigate to="/" replace />
  }

  return <AppShell>{children}</AppShell>
}

function RootRoute() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/"
        element={
          <Protected>
            <DashboardPage />
          </Protected>
        }
      />
      <Route
        path="/inspections"
        element={
          <Protected>
            <InspectionsPage />
          </Protected>
        }
      />
      {/* The runner is deliberately chrome-free on mobile: one question per screen. */}
      <Route
        path="/inspections/:id/run"
        element={
          <Protected>
            <InspectionRunPage />
          </Protected>
        }
      />
      <Route
        path="/inspections/:id"
        element={
          <Protected>
            <InspectionReportPage />
          </Protected>
        }
      />
      <Route
        path="/issues"
        element={
          <Protected>
            <IssuesPage />
          </Protected>
        }
      />
      <Route
        path="/issues/:id"
        element={
          <Protected>
            <IssuesPage />
          </Protected>
        }
      />
      <Route
        path="/templates"
        element={
          <Protected>
            <TemplatesPage />
          </Protected>
        }
      />
      <Route
        path="/templates/:id"
        element={
          <Protected managerOnly>
            <TemplatesPage />
          </Protected>
        }
      />
      <Route
        path="/sites"
        element={
          <Protected managerOnly>
            <SitesPage />
          </Protected>
        }
      />
      <Route
        path="/team"
        element={
          <Protected adminOnly>
            <TeamPage />
          </Protected>
        }
      />
      <Route
        path="/audit"
        element={
          <Protected managerOnly>
            <AuditPage />
          </Protected>
        }
      />
      {/* Identity and integrations: the second factor is per person, so this one
          is open to every signed-in member and the server answers for the rest. */}
      <Route
        path="/security"
        element={
          <Protected>
            <SecurityPage />
          </Protected>
        }
      />
      <Route
        path="/instance"
        element={
          <Protected adminOnly>
            <InstanceSettingsPage />
          </Protected>
        }
      />
      <Route
        path="/platform"
        element={
          <Protected platformAdminOnly>
            <PlatformPage />
          </Protected>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('#root element is missing from index.html')

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        {/* Inside SessionProvider: the locale resolves from the signed-in
            user's `locale`, falling back to the instance default, then the
            browser. Outside BrowserRouter so the login screen is translated
            too. */}
        <SessionProvider>
          <LocaleProvider>
            <BrowserRouter>
              <Suspense fallback={<LoadingBlock />}>
                <RootRoute />
              </Suspense>
            </BrowserRouter>
          </LocaleProvider>
        </SessionProvider>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
)

// Service worker: precache the shell, and retry queued mutations as soon as
// the device is back online.
registerSW({ immediate: true })

window.addEventListener('online', () => void flushOutbox())
window.addEventListener('focus', () => void flushOutbox())
