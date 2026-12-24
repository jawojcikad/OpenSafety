import { useEffect, useState, type ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '../lib/session'
import { useLiveEvents } from '../lib/live'
import { flushOutbox, subscribeSync, type SyncState } from '../lib/offline'
import { useI18n } from '../lib/i18n'
import { roleLabel } from '../lib/format'
import { LanguageSwitcher } from './language-switcher'
import { OrgSwitcher } from './org-switcher'
import { Avatar, Badge, Button, cn } from './ui'

interface NavItem {
  to: string
  label: string
  icon: ReactNode
  badge?: number
  end?: boolean
}

const Icon = ({ path, className }: { path: string; className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className={cn('size-5', className)}>
    <path d={path} strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

const icons = {
  dashboard: 'M4 13h6V4H4v9Zm0 7h6v-5H4v5Zm10 0h6v-9h-6v9Zm0-16v5h6V4h-6Z',
  clipboard:
    'M9 4h6a1 1 0 0 1 1 1v1h2a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h2V5a1 1 0 0 1 1-1Zm0 3h6V6H9v1Z',
  warning: 'M12 9v4m0 4h.01M10.3 4.3 2.6 18a1 1 0 0 0 .9 1.5h17a1 1 0 0 0 .9-1.5L13.7 4.3a2 2 0 0 0-3.4 0Z',
  template: 'M4 5h16M4 12h16M4 19h10',
  building: 'M4 21V6a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v15M12 10h6a1 1 0 0 1 1 1v10M3 21h18M7 9h2m-2 4h2m-2 4h2',
  users: 'M16 20v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V20M9.5 10.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM17 4.2a3.5 3.5 0 0 1 0 6.6M21 20v-1.5a4 4 0 0 0-3-3.9',
  history: 'M12 8v4l2.5 2.5M3.5 12a8.5 8.5 0 1 0 2.6-6.1M3.5 5v4h4',
  sliders: 'M4 7h10m4 0h2M4 17h4m4 0h8M14 4v6M8 14v6',
  shield: 'M12 3 4 6v6c0 4.5 3.2 8.2 8 9 4.8-.8 8-4.5 8-9V6l-8-3Z',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-9 9h18M12 3c2.5 2.7 2.5 15.3 0 18M12 3c-2.5 2.7-2.5 15.3 0 18',
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout, isAdmin, canManageTemplates, canManageSites } = useSession()
  const { t } = useI18n()
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()
  const [mobileNav, setMobileNav] = useState(false)
  const [sync, setSync] = useState<SyncState>({ online: navigator.onLine, pending: 0, syncing: false, lastSyncedAt: null, lastError: null })
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => subscribeSync(setSync), [])
  useEffect(() => setMobileNav(false), [location.pathname])

  // Keep the sidebar counters fresh from the live feed.
  useLiveEvents(() => {})

  const navItems: NavItem[] = [
    { to: '/', label: t('nav.dashboard'), icon: <Icon path={icons.dashboard} />, end: true },
    { to: '/inspections', label: t('nav.inspections'), icon: <Icon path={icons.clipboard} /> },
    { to: '/issues', label: t('nav.actions'), icon: <Icon path={icons.warning} /> },
    { to: '/templates', label: t('nav.templates'), icon: <Icon path={icons.template} /> },
    ...(canManageSites ? [{ to: '/sites', label: t('nav.sites'), icon: <Icon path={icons.building} /> }] : []),
    ...(isAdmin ? [{ to: '/team', label: t('nav.team'), icon: <Icon path={icons.users} /> }] : []),
    ...(user?.role === 'admin' || user?.role === 'manager'
      ? [{ to: '/audit', label: t('nav.audit'), icon: <Icon path={icons.history} /> }]
      : []),
    // Administration of the instance itself is an administrator's job; the
    // control plane is a control-plane operator's.
    ...(isAdmin
      ? [{ to: '/instance', label: t('nav.instance'), icon: <Icon path={icons.sliders} /> }]
      : []),
    ...(user?.isPlatformAdmin
      ? [{ to: '/platform', label: t('nav.platform'), icon: <Icon path={icons.globe} /> }]
      : []),
    { to: '/security', label: t('nav.security'), icon: <Icon path={icons.shield} /> },
  ]

  const onSignOut = async () => {
    await logout()
    queryClient.clear()
    navigate('/login', { replace: true })
  }

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[248px_1fr]">
      {/* Sidebar (desktop) */}
      <aside className="sticky top-0 hidden h-dvh flex-col border-e border-edge bg-surface lg:flex">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <Logo />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold tracking-tight text-ink">OpenSafety</p>
            <p className="truncate text-[10px] tracking-wider text-faint uppercase">{t('shell.tagline')}</p>
          </div>
        </div>

        {/* Which instance the whole app is scoped to, when there is more than one. */}
        <div className="px-3 pb-2">
          <OrgSwitcher />
        </div>

        <nav className="flex-1 space-y-0.5 px-3">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors',
                  isActive ? 'bg-raised font-medium text-ink' : 'text-muted hover:bg-raised/60 hover:text-ink',
                )
              }
            >
              {item.icon}
              <span className="flex-1 truncate">{item.label}</span>
              {item.badge ? (
                <span className="num rounded-full bg-rose-500/20 px-1.5 text-[10px] font-medium text-rose-300">
                  {item.badge}
                </span>
              ) : null}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-edge p-3">
          <div className="mb-2">
            <SyncPill sync={sync} onSync={() => void flushOutbox()} />
          </div>
          <LanguageSwitcher className="mb-1" />
          <div className="flex items-center gap-2.5 rounded-xl px-2 py-2">
            <Avatar name={user?.name ?? '?'} hue={user?.avatarHue} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-ink">{user?.name}</p>
              <p className="truncate text-[10px] text-faint capitalize">{roleLabel(user?.role)}</p>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              title={t('nav.signOut')}
              className="rounded-lg p-1.5 text-faint transition-colors hover:bg-raised hover:text-rose-300"
            >
              <Icon path="M15 12H4m0 0 3.5-3.5M4 12l3.5 3.5M10 4h8a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-8" className="size-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="safe-top sticky top-0 z-40 flex items-center gap-3 border-b border-edge bg-canvas/90 px-4 py-3 backdrop-blur lg:hidden">
        <button
          type="button"
          onClick={() => setMobileNav((open) => !open)}
          className="rounded-lg p-2 text-muted hover:bg-raised"
          aria-label={t('nav.menu')}
        >
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
          </svg>
        </button>
        <Logo />
        <span className="flex-1 truncate text-sm font-semibold text-ink">OpenSafety</span>
        <OrgSwitcher compact />
        <SyncPill sync={sync} compact onSync={() => void flushOutbox()} />
        <button type="button" onClick={() => setMenuOpen((open) => !open)} aria-label={t('shell.userMenu')}>
          <Avatar name={user?.name ?? '?'} hue={user?.avatarHue} size="sm" />
        </button>
      </header>

      {mobileNav ? (
        <div className="fixed inset-0 top-[57px] z-40 bg-canvas/95 backdrop-blur lg:hidden">
          <nav className="space-y-1 p-4">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 rounded-xl px-4 py-3.5 text-base',
                    isActive ? 'bg-raised font-medium text-ink' : 'text-muted',
                  )
                }
              >
                {item.icon}
                {item.label}
              </NavLink>
            ))}
            <button
              type="button"
              onClick={onSignOut}
              className="w-full rounded-xl px-4 py-3.5 text-start text-base text-rose-300"
            >
              {t('nav.signOut')}
            </button>
          </nav>
        </div>
      ) : null}

      {menuOpen ? (
        <div className="fixed end-4 top-[60px] z-50 w-56 rounded-xl border border-edge bg-surface p-3 shadow-xl lg:hidden">
          <div className="mb-2 flex items-center gap-2.5 px-1">
            <Avatar name={user?.name ?? '?'} hue={user?.avatarHue} size="sm" />
            <div className="min-w-0">
              <p className="truncate text-sm text-ink">{user?.name}</p>
              <p className="truncate text-[11px] text-faint">{user?.email}</p>
            </div>
          </div>
          <LanguageSwitcher className="mb-1" />
          <Button block size="sm" variant="ghost" onClick={onSignOut}>
            {t('nav.signOut')}
          </Button>
        </div>
      ) : null}

      <main className="min-w-0 pb-24 lg:pb-10">
        <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">{children}</div>
      </main>

      {/* Mobile bottom tab bar */}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 flex border-t border-edge bg-surface/95 backdrop-blur lg:hidden">
        {navItems.slice(0, 4).map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              cn(
                'flex flex-1 flex-col items-center gap-1 py-2.5 text-[10px]',
                isActive ? 'text-brand' : 'text-faint',
              )
            }
          >
            {item.icon}
            {item.label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}

function Logo() {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand/15 text-brand">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="size-5">
        <path d="M12 3 4 6v6c0 4.5 3.2 8.2 8 9 4.8-.8 8-4.5 8-9V6l-8-3Z" strokeLinejoin="round" />
        <path d="m9 12 2 2 4-4" strokeLinecap="round" />
      </svg>
    </span>
  )
}

function SyncPill({
  sync,
  compact = false,
  onSync,
}: {
  sync: SyncState
  compact?: boolean
  onSync: () => void
}) {
  const { t } = useI18n()
  if (!sync.online) {
    return (
      <Badge className="border-amber-500/30 bg-amber-500/15 text-amber-300" dot>
        {t(compact ? 'shell.offline' : 'shell.offlineSaved')}
      </Badge>
    )
  }
  if (sync.pending > 0) {
    return (
      <button type="button" onClick={onSync} title={t('shell.syncNow')}>
        <Badge className="border-brand/30 bg-brand/15 text-brand" dot>
          {compact ? sync.pending : t('shell.syncing', { count: sync.pending })}
        </Badge>
      </button>
    )
  }
  if (compact) {
    return <Badge className="border-emerald-500/25 bg-emerald-500/10 text-emerald-300">{t('shell.live')}</Badge>
  }
  return (
    <Badge className="border-emerald-500/25 bg-emerald-500/10 text-emerald-300" dot>
      {t('shell.allSynced')}
    </Badge>
  )
}
