import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { instance, type MembershipRole } from '../lib/admin-api'
import { queryKeys } from '../lib/query'
import { useI18n, SUPPORTED_LOCALES, LOCALE_NAMES } from '../lib/i18n'
import { formatDateTime, formatNumber, formatRelative, membershipRoleLabel, membershipRoleStyle, orgStatusLabel, orgStatusStyle } from '../lib/format'
import { ErrorNotice } from '../components/feedback'
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Progress,
  Select,
  Skeleton,
  Toggle,
  cn,
  useToast,
} from '../components/ui'

/**
 * Administration of the instance the caller is currently working in.
 *
 * Every panel here writes through `lib/admin-api.ts` and then invalidates the
 * affected keys, so a saved value is immediately the value the meters and the
 * chain check were computed from. Tenant switching (the sidebar switcher) does
 * not route through this page: it changes which instance `/api/.../current`
 * resolves to and drops the whole cache.
 */

const MEMBERSHIP_ROLES: MembershipRole[] = ['admin', 'manager', 'inspector', 'viewer']

/** Curated IANA zones: a picker beats free text on a phone, and the server
 *  accepts any string, so an unusual zone can still be typed via the API. */
const TIMEZONES = [
  'UTC',
  'Europe/Warsaw',
  'Europe/Berlin',
  'Europe/Madrid',
  'Europe/London',
  'Europe/Kyiv',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'America/Sao_Paulo',
  'Africa/Lagos',
  'Africa/Johannesburg',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Tokyo',
  'Australia/Sydney',
]

/** One quota line: what it counts, how much is used, and the ceiling. */
function UsageBar({
  label,
  used,
  limit,
  atLimit,
}: {
  label: string
  used: number
  limit: number
  atLimit: boolean
}) {
  const { t } = useI18n()
  const ratio = limit > 0 ? (used / limit) * 100 : 0
  const tone = atLimit ? 'critical' : ratio >= 80 ? 'warn' : 'brand'
  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted">{label}</span>
        <span className={cn('num text-xs', atLimit ? 'text-critical' : ratio >= 80 ? 'text-warn' : 'text-ink')}>
          {limit > 0 ? `${formatNumber(used)} / ${formatNumber(limit)}` : t('instance.usage.unlimited')}
        </span>
      </div>
      <Progress
        value={limit > 0 ? ratio : 100}
        barClassName={tone === 'critical' ? 'bg-critical' : tone === 'warn' ? 'bg-warn' : 'bg-brand'}
      />
      {atLimit ? (
        <p className="mt-1 text-[11px] text-critical">
          {t('instance.usage.atLimitHint', { limit: formatNumber(limit) })}
        </p>
      ) : null}
    </div>
  )
}

const Fieldset = ({ children, columns = 2 }: { children: ReactNode; columns?: 1 | 2 }) => (
  <div className={cn('grid gap-4', columns === 2 ? 'sm:grid-cols-2' : '')}>{children}</div>
)

export default function InstanceSettingsPage() {
  const { t } = useI18n()
  const toast = useToast()
  const queryClient = useQueryClient()

  const current = useQuery({
    queryKey: queryKeys.orgCurrent,
    queryFn: () => instance.current(),
  })
  const usage = useQuery({
    queryKey: queryKeys.orgUsage,
    queryFn: () => instance.usage(),
  })
  const chain = useQuery({
    queryKey: queryKeys.orgAuditChain,
    queryFn: () => instance.verifyAudit(),
  })

  const org = current.data?.org

  const [name, setName] = useState('')
  const [locale, setLocale] = useState('en')
  const [timezone, setTimezone] = useState('UTC')
  const [primaryColor, setPrimaryColor] = useState('')
  const [accentColor, setAccentColor] = useState('')
  const [senderName, setSenderName] = useState('')
  const [supportUrl, setSupportUrl] = useState('')
  const [settings, setSettings] = useState({
    escalationDays: 7,
    requireVerification: true,
    autoCloseDays: 30,
    retentionDays: 365,
    purgeAttachments: false,
    scheduleTimezone: 'UTC',
  })
  const [dirty, setDirty] = useState<Record<string, boolean>>({})

  // Seed the forms once the instance lands. Every later render is driven by the
  // stored value, so a server-normalised field shows up rather than the typo
  // that was typed.
  useEffect(() => {
    if (!org) return
    setName(org.name)
    setLocale(org.locale)
    setTimezone(org.timezone)
    setPrimaryColor(org.branding.primaryColor)
    setAccentColor(org.branding.accentColor)
    setSenderName(org.branding.emailSenderName ?? '')
    setSupportUrl(org.branding.supportUrl ?? '')
    setSettings(org.settings)
    setDirty({})
  }, [org])

  const mark = (field: string) => setDirty((state) => ({ ...state, [field]: true }))
  const clearDirty = (...fields: string[]) =>
    setDirty((state) => {
      const next = { ...state }
      for (const field of fields) delete next[field]
      return next
    })

  const refreshTenant = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.orgCurrent })
    void queryClient.invalidateQueries({ queryKey: queryKeys.orgUsage })
  }

  const saveIdentity = useMutation({
    mutationFn: () => instance.update({ name: name.trim(), defaultLocale: locale, defaultTimezone: timezone }),
    onSuccess: () => {
      clearDirty('name', 'locale', 'timezone')
      refreshTenant()
      toast.push(t('instance.identity.saved'), 'success')
    },
    onError: (error) => toast.push(t('instance.identity.saveError', { message: error.message }), 'error'),
  })

  const saveBranding = useMutation({
    mutationFn: () =>
      instance.update({
        branding: {
          primaryColor: primaryColor.trim(),
          accentColor: accentColor.trim(),
          emailSenderName: senderName.trim() || null,
          supportUrl: supportUrl.trim() || null,
        },
      }),
    onSuccess: () => {
      clearDirty('branding')
      refreshTenant()
      toast.push(t('instance.branding.saved'), 'success')
    },
    onError: (error) => toast.push(t('instance.branding.saveError', { message: error.message }), 'error'),
  })

  const savePolicy = useMutation({
    mutationFn: () => instance.update({ settings }),
    onSuccess: () => {
      clearDirty('settings')
      refreshTenant()
      toast.push(t('instance.policy.saved'), 'success')
    },
    onError: (error) => toast.push(t('instance.policy.saveError', { message: error.message }), 'error'),
  })

  const exportMutation = useMutation({
    mutationFn: () => instance.requestExport(),
    onSuccess: (result) => {
      toast.push(t('instance.export.queued', { job: result.jobId }), 'success')
    },
    onError: (error) => toast.push(t('instance.export.error', { message: error.message }), 'error'),
  })

  const timezoneOptions =
    org && !TIMEZONES.includes(org.timezone) ? [...TIMEZONES, org.timezone] : TIMEZONES

  return (
    <div className="space-y-6">
      <PageHeader
        title={org?.name ?? t('instance.title')}
        subtitle={org ? <span className="text-muted">{t('instance.subtitle')}</span> : t('instance.subtitle')}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {org ? (
              <>
                <Badge className={orgStatusStyle(org.status)} dot>
                  {orgStatusLabel(org.status)}
                </Badge>
                <Badge>{org.slug}</Badge>
              </>
            ) : null}
          </div>
        }
      />

      {current.error ? (
        <ErrorNotice
          message={t('instance.loadError', { message: current.error.message })}
          onRetry={() => void current.refetch()}
          retryLabel={t('common.tryAgain')}
        />
      ) : null}

      <div className="grid gap-6 xl:grid-cols-2">
        {/* --- identity ------------------------------------------------- */}
        <Card>
          <CardHeader title={t('instance.identity.title')} subtitle={t('instance.identity.subtitle')} />
          <form
            className="space-y-4 p-5"
            onSubmit={(event: FormEvent) => {
              event.preventDefault()
              saveIdentity.mutate()
            }}
          >
            <Field label={t('instance.field.name')} required hint={t('instance.field.nameHint')}>
              <Input value={name} onChange={(event) => { setName(event.target.value); mark('name') }} required minLength={2} maxLength={140} />
            </Field>
            <Fieldset>
              <Field label={t('instance.field.defaultLocale')} hint={t('instance.field.defaultLocaleHint')}>
                <Select value={locale} onChange={(event) => { setLocale(event.target.value); mark('locale') }}>
                  {SUPPORTED_LOCALES.map((option) => (
                    <option key={option} value={option}>
                      {LOCALE_NAMES[option]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('instance.field.defaultTimezone')} hint={t('instance.field.defaultTimezoneHint')}>
                <Select value={timezone} onChange={(event) => { setTimezone(event.target.value); mark('timezone') }}>
                  {timezoneOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </Select>
              </Field>
            </Fieldset>
            <div className="flex justify-end">
              <Button type="submit" variant="primary" loading={saveIdentity.isPending} disabled={!dirty.name && !dirty.locale && !dirty.timezone}>
                {saveIdentity.isPending ? t('common.saving') : t('common.save')}
              </Button>
            </div>
          </form>
        </Card>

        {/* --- branding -------------------------------------------------- */}
        <Card>
          <CardHeader
            title={t('instance.branding.title')}
            subtitle={t('instance.branding.subtitle')}
            action={
              primaryColor && accentColor ? (
                <span className="flex items-center gap-1">
                  <span className="size-5 rounded-full border border-edge" style={{ background: primaryColor }} aria-hidden />
                  <span className="size-5 rounded-full border border-edge" style={{ background: accentColor }} aria-hidden />
                </span>
              ) : null
            }
          />
          <form
            className="space-y-4 p-5"
            onSubmit={(event: FormEvent) => {
              event.preventDefault()
              saveBranding.mutate()
            }}
          >
            <Fieldset>
              <Field label={t('instance.field.primaryColor')} hint={t('instance.field.colorHint')}>
                <Input
                  value={primaryColor}
                  onChange={(event) => { setPrimaryColor(event.target.value); mark('branding') }}
                  placeholder="#38bdf8"
                  inputMode="text"
                  spellCheck={false}
                  className="font-mono"
                />
              </Field>
              <Field label={t('instance.field.accentColor')} hint={t('instance.field.colorHint')}>
                <Input
                  value={accentColor}
                  onChange={(event) => { setAccentColor(event.target.value); mark('branding') }}
                  placeholder="#34d399"
                  inputMode="text"
                  spellCheck={false}
                  className="font-mono"
                />
              </Field>
            </Fieldset>
            <Field label={t('instance.field.emailSender')} hint={t('instance.field.emailSenderHint')}>
              <Input value={senderName} onChange={(event) => { setSenderName(event.target.value); mark('branding') }} maxLength={80} />
            </Field>
            <Field label={t('instance.field.supportUrl')} hint={t('instance.field.supportUrlHint')}>
              <Input
                value={supportUrl}
                onChange={(event) => { setSupportUrl(event.target.value); mark('branding') }}
                placeholder="https://support.example.com/opensafety"
                inputMode="url"
              />
            </Field>
            <div className="flex justify-end">
              <Button type="submit" variant="primary" loading={saveBranding.isPending} disabled={!dirty.branding}>
                {saveBranding.isPending ? t('common.saving') : t('common.save')}
              </Button>
            </div>
          </form>
        </Card>
      </div>

      {/* --- policy ------------------------------------------------------ */}
      <Card>
        <CardHeader title={t('instance.policy.title')} subtitle={t('instance.policy.subtitle')} />
        <form
          className="space-y-5 p-5"
          onSubmit={(event: FormEvent) => {
            event.preventDefault()
            savePolicy.mutate()
          }}
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t('instance.field.escalationDays')} hint={t('instance.field.escalationDaysHint')}>
              <Input
                type="number"
                min={0}
                max={365}
                inputMode="numeric"
                value={settings.escalationDays}
                onChange={(event) => setSettings((value) => ({ ...value, escalationDays: Number(event.target.value) }))}
                onBlur={() => mark('settings')}
              />
            </Field>
            <Field label={t('instance.field.autoCloseDays')} hint={t('instance.field.autoCloseDaysHint')}>
              <Input
                type="number"
                min={0}
                max={365}
                inputMode="numeric"
                value={settings.autoCloseDays}
                onChange={(event) => setSettings((value) => ({ ...value, autoCloseDays: Number(event.target.value) }))}
                onBlur={() => mark('settings')}
              />
            </Field>
            <Field label={t('instance.field.retentionDays')} hint={t('instance.field.retentionDaysHint')}>
              <Input
                type="number"
                min={0}
                max={3650}
                inputMode="numeric"
                value={settings.retentionDays}
                onChange={(event) => setSettings((value) => ({ ...value, retentionDays: Number(event.target.value) }))}
                onBlur={() => mark('settings')}
              />
            </Field>
          </div>

          <Field label={t('instance.field.scheduleTimezone')} hint={t('instance.field.scheduleTimezoneHint')} className="max-w-sm">
            <Select
              value={settings.scheduleTimezone}
              onChange={(event) => { setSettings((value) => ({ ...value, scheduleTimezone: event.target.value })); mark('settings') }}
            >
              {timezoneOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </Select>
          </Field>

          <div className="grid gap-3 sm:grid-cols-2">
            <Toggle
              checked={settings.requireVerification}
              onChange={(next) => { setSettings((value) => ({ ...value, requireVerification: next })); mark('settings') }}
              label={t('instance.field.requireVerification')}
              description={t('instance.field.requireVerificationDesc')}
            />
            <Toggle
              checked={settings.purgeAttachments}
              onChange={(next) => { setSettings((value) => ({ ...value, purgeAttachments: next })); mark('settings') }}
              label={t('instance.field.purgeAttachments')}
              description={t('instance.field.purgeAttachmentsDesc')}
            />
          </div>

          <div className="flex justify-end">
            <Button type="submit" variant="primary" loading={savePolicy.isPending} disabled={!dirty.settings}>
              {savePolicy.isPending ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        </form>
      </Card>

      {/* --- usage ------------------------------------------------------- */}
      <Card>
        <CardHeader
          title={t('instance.usage.title')}
          subtitle={t('instance.usage.subtitle')}
          action={usage.data ? <Badge>{t('instance.usage.plan', { plan: usage.data.plan })}</Badge> : null}
        />
        <div className="p-5">
          {usage.isLoading ? (
            <div className="space-y-5">
              {Array.from({ length: 5 }).map((_, index) => (
                <div key={index} className="space-y-2">
                  <Skeleton className="h-3 w-1/4" />
                  <Skeleton className="h-1.5 w-full" />
                </div>
              ))}
            </div>
          ) : usage.error ? (
            <ErrorNotice
              message={t('instance.usage.loadError', { message: usage.error.message })}
              onRetry={() => void usage.refetch()}
              retryLabel={t('common.tryAgain')}
            />
          ) : usage.data ? (
            <div className="grid gap-5 sm:grid-cols-2">
              <UsageBar label={t('instance.usage.members')} used={usage.data.usage.members} limit={usage.data.limits.seats} atLimit={Boolean(usage.data.atLimit.members)} />
              <UsageBar label={t('instance.usage.sites')} used={usage.data.usage.sites} limit={usage.data.limits.sites} atLimit={Boolean(usage.data.atLimit.sites)} />
              <UsageBar label={t('instance.usage.inspections')} used={usage.data.usage.inspectionsThisMonth} limit={usage.data.limits.inspectionsPerMonth} atLimit={Boolean(usage.data.atLimit.inspectionsThisMonth)} />
              <UsageBar label={t('instance.usage.storage')} used={usage.data.usage.storageMb} limit={usage.data.limits.storageMb} atLimit={Boolean(usage.data.atLimit.storage)} />
              <UsageBar label={t('instance.usage.webhooks')} used={usage.data.usage.webhooks} limit={usage.data.limits.webhooks} atLimit={Boolean(usage.data.atLimit.webhooks)} />
            </div>
          ) : null}
        </div>
      </Card>

      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <MembersCard />

        <div className="space-y-6">
          {/* --- audit chain -------------------------------------------- */}
          <Card className={cn(chain.data && !chain.data.ok && 'border-critical/50')}>
            <CardHeader
              title={t('instance.chain.title')}
              subtitle={t('instance.chain.subtitle')}
              action={
                <Button size="sm" onClick={() => void chain.refetch()} loading={chain.isFetching}>
                  {t('instance.chain.reverify')}
                </Button>
              }
            />
            <div className="space-y-3 p-5">
              {chain.isLoading ? (
                <>
                  <Skeleton className="h-6 w-2/3" />
                  <Skeleton className="h-3 w-1/2" />
                </>
              ) : chain.error ? (
                <ErrorNotice
                  message={t('instance.chain.loadError', { message: chain.error.message })}
                  onRetry={() => void chain.refetch()}
                  retryLabel={t('common.tryAgain')}
                />
              ) : chain.data?.ok ? (
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-pass" aria-hidden>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-5">
                        <path d="m5 12 4.5 4.5L19 7" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                    <p className="text-sm font-semibold text-pass">{t('instance.chain.healthy')}</p>
                  </div>
                  <p className="mt-1.5 text-xs text-muted">
                    {t('instance.chain.healthyBody', { count: formatNumber(chain.data.entries) })}
                  </p>
                </div>
              ) : chain.data ? (
                <div className="rounded-xl border border-critical/50 bg-critical/10 p-4">
                  <p className="text-sm font-semibold text-critical">{t('instance.chain.broken')}</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-ink">
                    {t('instance.chain.brokenBody', {
                      seq: chain.data.brokenAt?.seq ?? '—',
                      reason: chain.data.brokenAt?.reason ?? 'unknown',
                    })}
                  </p>
                </div>
              ) : null}

              {chain.data ? (
                <dl className="grid grid-cols-2 gap-3 border-t border-edge pt-3 text-xs">
                  <div>
                    <dt className="text-faint">{t('instance.chain.entries')}</dt>
                    <dd className="num mt-0.5 text-sm text-ink">{formatNumber(chain.data.entries)}</dd>
                  </div>
                  <div>
                    <dt className="text-faint">{t('instance.chain.checkedAt')}</dt>
                    <dd className="num mt-0.5 text-sm text-ink">{formatDateTime(chain.data.checkedAt)}</dd>
                  </div>
                </dl>
              ) : null}
            </div>
          </Card>

          {/* --- export ---------------------------------------------------- */}
          <Card>
            <CardHeader title={t('instance.export.title')} subtitle={t('instance.export.subtitle')} />
            <div className="space-y-3 p-5">
              <p className="text-xs text-muted">{t('instance.export.hint')}</p>
              <Button
                variant="primary"
                block
                loading={exportMutation.isPending}
                onClick={() => exportMutation.mutate()}
              >
                {t('instance.export.button')}
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Members
 * ------------------------------------------------------------------ */

interface MemberRow {
  membershipId: string
  role: MembershipRole
  status: string
  createdAt: string
  lastActiveAt: string | null
  user: { id: string; name: string; email: string; jobTitle: string | null; avatarHue: number }
}

/**
 * The roster, laid out exactly like the team page: a table on wide screens and
 * stacked cards on a phone, with the same badges and the same "last seen"
 * treatment. Only the columns differ — this list is keyed by membership and
 * carries a status the field team roster does not have.
 */
function MembersCard() {
  const { t } = useI18n()
  const toast = useToast()
  const queryClient = useQueryClient()
  const inviteFormId = useId()

  const [inviting, setInviting] = useState(false)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<MembershipRole>('inspector')
  const [suspending, setSuspending] = useState<{ member: MemberRow; next: boolean } | null>(null)
  const [emailError, setEmailError] = useState<string | null>(null)

  const members = useQuery({
    queryKey: queryKeys.orgMembers,
    queryFn: () => instance.members(),
  })
  const rows = members.data?.members ?? []

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.orgMembers })
    void queryClient.invalidateQueries({ queryKey: queryKeys.orgUsage })
  }

  const invite = useMutation({
    mutationFn: () => instance.addMember(email.trim().toLowerCase(), role),
    onSuccess: () => {
      setInviting(false)
      setEmail('')
      setEmailError(null)
      invite.reset()
      invalidate()
      toast.push(t('instance.members.added', { email: email.trim().toLowerCase() }), 'success')
    },
  })

  const update = useMutation({
    // The path segment is the *user* id: the server looks the membership up by
    // `memberships.userId`, so `membershipId` would never match.
    mutationFn: ({ member, patch }: { member: MemberRow; patch: { role?: MembershipRole; status?: string } }) =>
      instance.updateMember(member.user.id, patch),
    onSuccess: (_result, variables) => {
      setSuspending(null)
      update.reset()
      invalidate()
      if (variables.patch.status) {
        toast.push(
          t(variables.patch.status === 'disabled' ? 'instance.members.disabledToast' : 'instance.members.enabledToast', {
            name: variables.member.user.name,
          }),
          'success',
        )
      } else if (variables.patch.role) {
        toast.push(
          t('instance.members.roleChanged', {
            name: variables.member.user.name,
            role: membershipRoleLabel(variables.patch.role),
          }),
          'success',
        )
      }
    },
    onError: (error) => toast.push(error.message, 'error'),
  })

  const submitInvite = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setEmailError(t('instance.members.emailInvalid'))
      return
    }
    setEmailError(null)
    invite.mutate()
  }

  const statusBadge = (status: string) => {
    if (status === 'active') {
      return (
        <Badge className="border-emerald-500/25 bg-emerald-500/10 text-emerald-300" dot>
          {t('team.badgeActive')}
        </Badge>
      )
    }
    if (status === 'invited') {
      return (
        <Badge className="border-brand/30 bg-brand/15 text-brand" dot>
          {t('instance.members.statusInvited')}
        </Badge>
      )
    }
    return (
      <Badge className="border-edge bg-overlay text-faint" dot>
        {t('instance.members.statusDisabled')}
      </Badge>
    )
  }

  const roleSelect = (member: MemberRow) => (
    <Select
      value={member.role}
      aria-label={t('instance.members.roleAria', { name: member.user.name })}
      onChange={(event) =>
        update.mutate({ member, patch: { role: event.target.value as MembershipRole } })
      }
      className="h-9 w-full text-xs"
    >
      {MEMBERSHIP_ROLES.map((option) => (
        <option key={option} value={option}>
          {membershipRoleLabel(option)}
        </option>
      ))}
    </Select>
  )

  const disableButton = (member: MemberRow, layout: 'row' | 'stacked') => {
    const next = member.status !== 'active'
    const label = next ? t('instance.members.enable') : t('instance.members.disable')
    if (layout === 'stacked') {
      return (
        <Button size="sm" onClick={() => setSuspending({ member, next })}>
          {label}
        </Button>
      )
    }
    return (
      <Button size="sm" onClick={() => setSuspending({ member, next })}>
        {label}
      </Button>
    )
  }

  const lastActive = (member: MemberRow) =>
    member.lastActiveAt ? (
      <span className="text-xs text-muted" title={formatDateTime(member.lastActiveAt)}>
        {formatRelative(member.lastActiveAt)}
      </span>
    ) : (
      <span className="text-xs text-faint">{t('instance.members.neverActive')}</span>
    )

  return (
    <Card>
      <CardHeader
        title={t('instance.members.title')}
        subtitle={t('instance.members.subtitle')}
        action={
          <Button size="sm" variant="primary" onClick={() => { invite.reset(); setInviting(true) }}>
            {t('instance.members.add')}
          </Button>
        }
      />

      {members.isLoading ? (
        <div className="divide-y divide-edge">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="flex items-center gap-3 px-5 py-4">
              <Skeleton className="size-9 shrink-0 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3.5 w-1/3" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </div>
          ))}
        </div>
      ) : members.error ? (
        <div className="p-4">
          <ErrorNotice
            message={t('instance.members.loadError', { message: members.error.message })}
            onRetry={() => void members.refetch()}
            retryLabel={t('common.tryAgain')}
          />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          title={t('instance.members.empty')}
          description={t('instance.members.emptyBody')}
          action={
            <Button variant="primary" onClick={() => setInviting(true)}>
              {t('instance.members.add')}
            </Button>
          }
        />
      ) : (
        <>
          {/* Desktop: table */}
          <table className="hidden w-full table-fixed lg:table">
            <thead className="border-b border-edge text-[11px] text-faint uppercase">
              <tr>
                <th className="w-[34%] px-5 py-3 text-start font-medium">{t('team.col.user')}</th>
                <th className="w-[22%] px-5 py-3 text-start font-medium">{t('team.col.role')}</th>
                <th className="w-[18%] px-5 py-3 text-start font-medium">{t('team.col.lastSeen')}</th>
                <th className="w-[14%] px-5 py-3 text-start font-medium">{t('team.col.status')}</th>
                <th className="w-[12%] px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {rows.map((member) => (
                <tr key={member.membershipId} className="transition-colors hover:bg-raised/40">
                  <td className="px-5 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar name={member.user.name} hue={member.user.avatarHue} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink">{member.user.name}</p>
                        <p className="truncate text-[11px] text-faint">{member.user.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-2">
                      <Badge className={membershipRoleStyle(member.role)}>{membershipRoleLabel(member.role)}</Badge>
                    </div>
                    <div className="mt-1.5">{roleSelect(member)}</div>
                  </td>
                  <td className="px-5 py-3">{lastActive(member)}</td>
                  <td className="px-5 py-3">{statusBadge(member.status)}</td>
                  <td className="px-5 py-3 text-end">{disableButton(member, 'row')}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Mobile: stacked cards */}
          <ul className="divide-y divide-edge lg:hidden">
            {rows.map((member) => (
              <li key={member.membershipId} className="space-y-3 p-4">
                <div className="flex items-start gap-3">
                  <Avatar name={member.user.name} hue={member.user.avatarHue} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-medium text-ink">{member.user.name}</span>
                      <Badge className={membershipRoleStyle(member.role)}>{membershipRoleLabel(member.role)}</Badge>
                      {statusBadge(member.status)}
                    </div>
                    <p className="truncate text-xs text-faint">{member.user.email}</p>
                    <p className="mt-0.5 truncate text-[11px] text-muted">
                      {lastActive(member)}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-[1fr_auto] gap-2">
                  {roleSelect(member)}
                  {disableButton(member, 'stacked')}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {/* --- invite ------------------------------------------------------ */}
      <Modal
        open={inviting}
        onClose={() => setInviting(false)}
        title={t('instance.members.modal.title')}
        description={t('instance.members.modal.description')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setInviting(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" loading={invite.isPending} type="submit" form={inviteFormId}>
              {t('instance.members.modal.add')}
            </Button>
          </>
        }
      >
        <form id={inviteFormId} className="space-y-4" onSubmit={submitInvite}>
          <Field label={t('instance.members.modal.email')} required error={emailError ?? undefined}>
            <Input
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="name@company.com"
              inputMode="email"
              autoComplete="off"
            />
          </Field>
          <Field label={t('instance.members.modal.role')}>
            <Select value={role} onChange={(event) => setRole(event.target.value as MembershipRole)}>
              {MEMBERSHIP_ROLES.map((option) => (
                <option key={option} value={option}>
                  {membershipRoleLabel(option)}
                </option>
              ))}
            </Select>
          </Field>
          {invite.error ? (
            <ErrorNotice message={invite.error.message} />
          ) : null}
        </form>
      </Modal>

      {/* --- disable / enable -------------------------------------------- */}
      <Modal
        open={suspending !== null}
        onClose={() => setSuspending(null)}
        title={t(suspending?.next ? 'instance.members.enableTitle' : 'instance.members.disableTitle')}
        description={suspending?.member.user.name}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setSuspending(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant={suspending?.next ? 'primary' : 'danger'}
              loading={update.isPending}
              onClick={() => {
                if (!suspending) return
                update.mutate({
                  member: suspending.member,
                  patch: { status: suspending.next ? 'active' : 'disabled' },
                })
              }}
            >
              {t(suspending?.next ? 'instance.members.enable' : 'instance.members.disable')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          {t(suspending?.next ? 'instance.members.enableBody' : 'instance.members.disableBody', {
            name: suspending?.member.user.name ?? '',
          })}
        </p>
      </Modal>
    </Card>
  )
}
