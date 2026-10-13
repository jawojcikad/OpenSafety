import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { instance } from '../lib/admin-api'
import { queryKeys } from '../lib/query'
import { useSession } from '../lib/session'
import { useI18n } from '../lib/i18n'
import { setTenantSlug } from '../lib/tenant'
import { membershipRoleLabel, orgStatusLabel, planLabel, planStyle, orgStatusStyle } from '../lib/format'
import { Badge, cn, useToast } from './ui'

/**
 * Instance switcher.
 *
 * The API binds every request to the instance named by the `X-Org-Slug` header,
 * so picking an entry here republishes that slug (`lib/tenant.ts`) and then
 * throws the query cache away — every cached page, list and stat belongs to the
 * instance it was fetched for, and keeping them would show the old instance's
 * numbers under the new instance's name.
 *
 * The session is reloaded for the same reason: role, permissions and the
 * resolved locale are per instance, and `/api/auth/me` folds the instance
 * defaults into them.
 *
 * Rendered nothing at all when the caller belongs to a single instance (or
 * before the membership list has arrived) — there is nothing to switch to, and
 * an empty control in the sidebar header would only add noise.
 */

const Building = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className={className} aria-hidden="true">
    <path d="M4 21V6a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v15M12 10h6a1 1 0 0 1 1 1v10M3 21h18" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

const Chevron = ({ open }: { open: boolean }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-180')}
    aria-hidden="true"
  >
    <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export function OrgSwitcher({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { user, refresh } = useSession()
  const { t } = useI18n()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [switching, setSwitching] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  const { data } = useQuery({
    queryKey: queryKeys.instancesMine,
    queryFn: () => instance.mine(),
    enabled: Boolean(user),
    staleTime: 5 * 60_000,
  })

  // A click anywhere else, or Escape, dismisses the list — same contract as the
  // language switcher it sits next to.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const entries = data?.instances ?? []
  const currentId = data?.current ?? null
  if (!user || entries.length < 2) return null

  const current = entries.find((entry) => entry.id === currentId) ?? entries[0]!

  const choose = async (slug: string, name: string) => {
    setOpen(false)
    if (slug === current.slug) return
    setSwitching(true)
    try {
      const applied = setTenantSlug(slug)
      if (applied === null) {
        toast.push(t('org.switchFailed', { name }), 'error')
        return
      }
      // Drop tenant-scoped data first, then let the new session repopulate.
      queryClient.clear()
      await refresh()
      await queryClient.invalidateQueries()
      toast.push(t('org.switched', { name }), 'success')
    } finally {
      setSwitching(false)
    }
  }

  const statusBadge = (status: string) =>
    status === 'active' ? null : (
      <Badge className={orgStatusStyle(status)} dot>
        {orgStatusLabel(status)}
      </Badge>
    )

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t('org.switchLabel')}
        title={t('org.switchLabel')}
        className={cn(
          'flex items-center gap-2 rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink',
          compact ? 'p-2' : 'w-full px-2 py-1.5 text-start',
        )}
      >
        <Building className="size-4 shrink-0" />
        {!compact ? (
          <>
            <span className="min-w-0 flex-1 truncate text-start text-xs">{current.name}</span>
            {statusBadge(current.status)}
          </>
        ) : null}
        <Chevron open={open} />
      </button>

      {open ? (
        <div
          role="listbox"
          aria-label={t('org.switchLabel')}
          className={cn(
            'absolute z-50 w-64 rounded-xl border border-edge bg-overlay p-1 shadow-xl',
            // Opens downwards in the top bar and upwards in the sidebar footer,
            // so the list never leaves a 375 px viewport in either position.
            compact ? 'top-full mt-1 start-0' : 'bottom-full mb-1 end-0',
          )}
        >
          <p className="px-2.5 py-1.5 text-[10px] font-medium tracking-wider text-faint uppercase">
            {t('org.switchLabel')}
          </p>
          {entries.map((entry) => {
            const active = entry.slug === current.slug
            return (
              <button
                key={entry.id}
                type="button"
                role="option"
                aria-selected={active}
                disabled={switching}
                onClick={() => void choose(entry.slug, entry.name)}
                className={cn(
                  'flex w-full flex-col gap-1 rounded-lg px-2.5 py-2 text-start transition-colors',
                  'disabled:opacity-60',
                  active ? 'bg-brand/15' : 'hover:bg-raised',
                )}
              >
                <div className="flex items-center gap-2">
                  {active ? <span className="text-xs text-brand" aria-hidden="true">✓</span> : null}
                  <span className={cn('min-w-0 flex-1 truncate text-sm', active ? 'text-brand' : 'text-ink')}>
                    {entry.name}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 ps-5">
                  <Badge className={planStyle(entry.plan)}>{planLabel(entry.plan)}</Badge>
                  {statusBadge(entry.status)}
                  <span className="text-[10px] text-faint">{membershipRoleLabel(entry.role)}</span>
                  {entry.isCustomRole ? (
                    <span className="text-[10px] text-faint">{t('org.customRole')}</span>
                  ) : null}
                </div>
              </button>
            )
          })}
          {switching ? (
            <p className="border-t border-edge px-2.5 pt-2 pb-1 text-[10px] text-brand">{t('org.switching')}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
