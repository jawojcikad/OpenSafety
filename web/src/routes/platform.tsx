import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  platform,
  type FleetInstance,
  type IsolationMode,
  type OrgFeatures,
  type OrgLimits,
  type OrgStatus,
  type Plan,
} from '../lib/admin-api'
import { queryKeys } from '../lib/query'
import { useSession } from '../lib/session'
import { LOCALE_NAMES, SUPPORTED_LOCALES, useI18n } from '../lib/i18n'
import {
  formatDateTime,
  formatNumber,
  formatRelative,
  isolationLabel,
  orgStatusLabel,
  orgStatusStyle,
  planLabel,
  planStyle,
} from '../lib/format'
import { ErrorNotice } from '../components/feedback'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
  Stat,
  Toggle,
  cn,
  useToast,
} from '../components/ui'

/**
 * The control plane.
 *
 * This is the only page that is not scoped to the caller's own instance: it
 * lists every tenant, changes what it is entitled to, and can schedule the
 * erasure of one. Each of those three things is guarded in the UI as well as on
 * the server — a suspension states what it blocks, an erasure asks for the
 * instance slug to be typed out.
 */

const PLANS: Plan[] = ['trial', 'starter', 'business', 'enterprise']
const ISOLATIONS: IsolationMode[] = ['shared', 'schema', 'database']
const REGIONS = ['eu-central-1', 'eu-west-1', 'us-east-1', 'us-west-2', 'ap-south-1', 'me-south-1']
const TIMEZONES = ['UTC', 'Europe/Warsaw', 'Europe/Berlin', 'Europe/London', 'America/New_York', 'Asia/Tokyo']

const LIMIT_FIELDS: { key: keyof OrgLimits; labelKey: string }[] = [
  { key: 'seats', labelKey: 'platform.limit.seats' },
  { key: 'sites', labelKey: 'platform.limit.sites' },
  { key: 'inspectionsPerMonth', labelKey: 'platform.limit.inspections' },
  { key: 'storageMb', labelKey: 'platform.limit.storage' },
  { key: 'webhooks', labelKey: 'platform.limit.webhooks' },
  { key: 'apiCallsPerDay', labelKey: 'platform.limit.apiCalls' },
]

const FEATURE_FIELDS: { key: keyof OrgFeatures; labelKey: string; descriptionKey: string }[] = [
  { key: 'sso', labelKey: 'platform.feature.sso', descriptionKey: 'platform.feature.ssoDesc' },
  { key: 'scim', labelKey: 'platform.feature.scim', descriptionKey: 'platform.feature.scimDesc' },
  { key: 'mfaRequired', labelKey: 'platform.feature.mfa', descriptionKey: 'platform.feature.mfaDesc' },
  { key: 'approvals', labelKey: 'platform.feature.approvals', descriptionKey: 'platform.feature.approvalsDesc' },
  { key: 'whiteLabel', labelKey: 'platform.feature.whiteLabel', descriptionKey: 'platform.feature.whiteLabelDesc' },
  { key: 'dataResidency', labelKey: 'platform.feature.dataResidency', descriptionKey: 'platform.feature.dataResidencyDesc' },
  { key: 'apiAccess', labelKey: 'platform.feature.apiAccess', descriptionKey: 'platform.feature.apiAccessDesc' },
  { key: 'webhooks', labelKey: 'platform.feature.webhooks', descriptionKey: 'platform.feature.webhooksDesc' },
]

/**
 * The fleet list carries limits but not features, so a failed detail read must
 * not leave a half-filled form whose toggles claim "off" for features the
 * instance actually has.
 */
const NO_LIMITS: OrgLimits = {
  seats: 0,
  sites: 0,
  inspectionsPerMonth: 0,
  storageMb: 0,
  webhooks: 0,
  apiCallsPerDay: 0,
}

const NO_FEATURES: OrgFeatures = {
  sso: false,
  scim: false,
  mfaRequired: false,
  approvals: false,
  whiteLabel: false,
  dataResidency: false,
  apiAccess: false,
  webhooks: false,
}

const JOB_STATUS_KEY: Record<string, string> = {
  pending: 'platform.job.pending',
  running: 'platform.job.running',
  done: 'platform.job.done',
  failed: 'platform.job.failed',
  cancelled: 'platform.job.cancelled',
}

const JOB_STATUS_STYLE: Record<string, string> = {
  pending: 'border-edge bg-raised text-muted',
  running: 'border-brand/30 bg-brand/15 text-brand',
  done: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300',
  failed: 'border-amber-500/30 bg-amber-500/15 text-amber-300',
  cancelled: 'border-edge bg-overlay text-faint',
}

export default function PlatformPage() {
  const { user } = useSession()
  const { t } = useI18n()

  const [provisioning, setProvisioning] = useState(false)
  const [managing, setManaging] = useState<FleetInstance | null>(null)
  const [purging, setPurging] = useState<FleetInstance | null>(null)

  if (!user?.isPlatformAdmin) {
    return (
      <div className="py-10">
        <PageHeader title={t('platform.title')} subtitle={t('platform.subtitle')} />
        <Card>
          <EmptyState
            title={t('platform.restricted.title')}
            description={t('platform.restricted.body')}
          />
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('platform.title')}
        subtitle={<span className="text-muted">{t('platform.subtitle')}</span>}
        action={
          <Button variant="primary" onClick={() => setProvisioning(true)}>
            {t('platform.provision.button')}
          </Button>
        }
      />

      <StatsRow />
      <FleetCard onManage={setManaging} onPurge={setPurging} />
      <JobsCard />

      <ProvisionModal open={provisioning} onClose={() => setProvisioning(false)} />
      <ManageModal target={managing} onClose={() => setManaging(null)} />
      <PurgeModal target={purging} onClose={() => setPurging(null)} />
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Fleet counters
 * ------------------------------------------------------------------ */

function StatsRow() {
  const { t } = useI18n()
  const stats = useQuery({ queryKey: queryKeys.platformStats, queryFn: () => platform.stats() })

  if (stats.isLoading) {
    return (
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }).map((_, index) => (
          <Skeleton key={index} className="h-24" />
        ))}
      </div>
    )
  }
  if (stats.error) {
    return (
      <ErrorNotice
        message={t('platform.stats.loadError', { message: stats.error.message })}
        onRetry={() => void stats.refetch()}
        retryLabel={t('common.tryAgain')}
      />
    )
  }
  if (!stats.data) return null

  const queue = stats.data.queue
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
      <Stat label={t('platform.stat.instances')} value={formatNumber(stats.data.instances)} tone="brand" />
      <Stat label={t('platform.stat.users')} value={formatNumber(stats.data.users)} />
      <Stat
        label={t('platform.stat.inspections')}
        value={formatNumber(stats.data.inspections)}
        hint={t('platform.stat.inspectionsHint', { count: formatNumber(stats.data.inspectionsLast24h) })}
      />
      <Stat label={t('platform.stat.issues')} value={formatNumber(stats.data.issues)} />
      <Stat label={t('platform.stat.storage')} value={t('platform.stat.storageValue', { mb: formatNumber(stats.data.storageMb) })} />
      <Stat
        label={t('platform.stat.queue')}
        value={formatNumber(queue.pending + queue.running)}
        hint={t('platform.stat.queueHint', {
          failed: formatNumber(queue.failed),
          running: formatNumber(queue.running),
        })}
        tone={queue.failed > 0 ? 'fail' : queue.running > 0 ? 'brand' : 'pass'}
      />
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Fleet
 * ------------------------------------------------------------------ */

function FleetCard({
  onManage,
  onPurge,
}: {
  onManage: (instance: FleetInstance) => void
  onPurge: (instance: FleetInstance) => void
}) {
  const { t } = useI18n()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [statusFilter, setStatusFilter] = useState<string>('all')

  const fleet = useQuery({ queryKey: queryKeys.platformList, queryFn: () => platform.list() })
  const rows = fleet.data?.instances ?? []

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.platformList })
    void queryClient.invalidateQueries({ queryKey: queryKeys.platformStats })
  }

  const cancelPurge = useMutation({
    mutationFn: (id: string) => platform.cancelPurge(id),
    onSuccess: () => {
      invalidate()
      toast.push(t('platform.purge.cancelled'), 'success')
    },
    onError: (error) => toast.push(t('platform.actionError', { message: error.message }), 'error'),
  })

  const visible = useMemo(
    () => (statusFilter === 'all' ? rows : rows.filter((row) => row.status === statusFilter)),
    [rows, statusFilter],
  )

  const filters: { id: string; label: string; count: number }[] = [
    { id: 'all', label: t('platform.filter.all'), count: rows.length },
    ...(['active', 'suspended', 'purging', 'closed'] as const)
      .map((status) => ({
        id: status,
        label: orgStatusLabel(status),
        count: rows.filter((row) => row.status === status).length,
      }))
      .filter((option) => option.count > 0),
  ]

  const actions = (row: FleetInstance, layout: 'row' | 'stacked') => (
    <div className={cn(layout === 'stacked' && 'flex gap-2')}>
      <Button size="sm" onClick={() => onManage(row)}>
        {t('platform.manage')}
      </Button>
      {row.status === 'purging' ? (
        <Button size="sm" loading={cancelPurge.isPending} onClick={() => cancelPurge.mutate(row.id)}>
          {t('platform.purge.cancel')}
        </Button>
      ) : (
        <Button size="sm" variant="danger" onClick={() => onPurge(row)}>
          {t('platform.purge.button')}
        </Button>
      )}
    </div>
  )

  const nameCell = (row: FleetInstance) => (
    <div className="min-w-0">
      <p className="truncate text-sm font-medium text-ink">{row.name}</p>
      <p className="truncate text-[11px] text-faint">
        {row.slug} · {row.host}
      </p>
    </div>
  )

  const usageCell = (row: FleetInstance) => (
    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted">
      <span className="num">
        {formatNumber(row.usage.members)} / {formatNumber(row.limits.seats)} {t('platform.col.seats')}
      </span>
      <span className="num">
        {formatNumber(row.usage.sites)} / {formatNumber(row.limits.sites)} {t('platform.col.sites')}
      </span>
      <span className="num">
        {formatNumber(row.usage.inspections)} {t('platform.col.inspections')}
      </span>
      <span className="num text-rose-300">
        {formatNumber(row.usage.openIssues)} {t('platform.col.openIssues')}
      </span>
    </div>
  )

  const metaChips = (row: FleetInstance) => (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge className={planStyle(row.plan)}>{planLabel(row.plan)}</Badge>
      <Badge className={orgStatusStyle(row.status)} dot>
        {orgStatusLabel(row.status)}
      </Badge>
      <Badge>{isolationLabel(row.isolationMode)}</Badge>
      <Badge>{row.dataRegion}</Badge>
    </div>
  )

  return (
    <Card>
      <CardHeader
        title={t('platform.fleet.title')}
        subtitle={t('platform.fleet.subtitle')}
        action={<span className="num text-[11px] text-faint">{formatNumber(visible.length)}</span>}
      />

      {rows.length > 0 ? (
        <div className="scrollbar-none flex gap-1 overflow-x-auto border-b border-edge px-4 py-3">
          {filters.map((filter) => (
            <button
              key={filter.id}
              type="button"
              onClick={() => setStatusFilter(filter.id)}
              className={cn(
                'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs whitespace-nowrap transition-colors',
                statusFilter === filter.id ? 'bg-raised font-medium text-ink' : 'text-muted hover:text-ink',
              )}
            >
              {filter.label}
              <span className="num rounded-full bg-overlay px-1.5 text-[10px]">{filter.count}</span>
            </button>
          ))}
        </div>
      ) : null}

      {fleet.isLoading ? (
        <div className="divide-y divide-edge">
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} className="space-y-2 px-5 py-4">
              <Skeleton className="h-3.5 w-1/4" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          ))}
        </div>
      ) : fleet.error ? (
        <div className="p-4">
          <ErrorNotice
            message={t('platform.fleet.loadError', { message: fleet.error.message })}
            onRetry={() => void fleet.refetch()}
            retryLabel={t('common.tryAgain')}
          />
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          title={rows.length === 0 ? t('platform.fleet.empty') : t('platform.fleet.filtered')}
          description={rows.length === 0 ? t('platform.fleet.emptyBody') : t('platform.fleet.filteredBody')}
          action={
            rows.length > 0 ? (
              <Button onClick={() => setStatusFilter('all')}>{t('common.clearFilters')}</Button>
            ) : null
          }
        />
      ) : (
        <>
          {/* Desktop: table */}
          <table className="hidden w-full table-fixed lg:table">
            <thead className="border-b border-edge text-[11px] text-faint uppercase">
              <tr>
                <th className="w-[26%] px-5 py-3 text-start font-medium">{t('platform.col.instance')}</th>
                <th className="w-[24%] px-5 py-3 text-start font-medium">{t('platform.col.entitlements')}</th>
                <th className="w-[26%] px-5 py-3 text-start font-medium">{t('platform.col.usage')}</th>
                <th className="w-[14%] px-5 py-3 text-start font-medium">{t('platform.col.region')}</th>
                <th className="w-[10%] px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {visible.map((row) => (
                <tr key={row.id} className="transition-colors hover:bg-raised/40">
                  <td className="px-5 py-3.5">{nameCell(row)}</td>
                  <td className="px-5 py-3.5">{metaChips(row)}</td>
                  <td className="px-5 py-3.5">
                    {usageCell(row)}
                    {row.trialEndsAt ? (
                      <p className="mt-1 text-[11px] text-warn">
                        {t('platform.trialEnds', { when: formatRelative(row.trialEndsAt) })}
                      </p>
                    ) : null}
                    {row.purgeScheduledAt ? (
                      <p className="mt-1 text-[11px] text-critical">
                        {t('platform.purge.scheduled', { when: formatDateTime(row.purgeScheduledAt) })}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-5 py-3.5 text-xs text-muted">
                    <span className="truncate">{row.dataRegion}</span>
                    <span className="block truncate text-[11px] text-faint">{isolationLabel(row.isolationMode)}</span>
                  </td>
                  <td className="px-5 py-3.5 text-end">{actions(row, 'row')}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Mobile: stacked cards */}
          <ul className="divide-y divide-edge lg:hidden">
            {visible.map((row) => (
              <li key={row.id} className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  {nameCell(row)}
                  <span className="num shrink-0 text-[11px] text-faint">
                    {formatRelative(row.createdAt)}
                  </span>
                </div>
                {metaChips(row)}
                {usageCell(row)}
                {row.purgeScheduledAt ? (
                  <p className="text-[11px] text-critical">
                    {t('platform.purge.scheduled', { when: formatDateTime(row.purgeScheduledAt) })}
                  </p>
                ) : null}
                {actions(row, 'stacked')}
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  )
}

/* ------------------------------------------------------------------ *
 * Provisioning
 * ------------------------------------------------------------------ */

function ProvisionModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n()
  const toast = useToast()
  const queryClient = useQueryClient()
  const formId = `provision-${open ? 'open' : 'closed'}`

  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [plan, setPlan] = useState<Plan>('starter')
  const [isolation, setIsolation] = useState<IsolationMode>('shared')
  const [region, setRegion] = useState(REGIONS[0]!)
  const [locale, setLocale] = useState('en')
  const [timezone, setTimezone] = useState(TIMEZONES[0]!)
  const [ownerEmail, setOwnerEmail] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)

  const provision = useMutation({
    mutationFn: () =>
      platform.provision({
        name: name.trim(),
        ...(slug.trim() ? { slug: slug.trim().toLowerCase() } : {}),
        plan,
        isolationMode: isolation,
        dataRegion: region,
        locale,
        timezone,
        ...(ownerEmail.trim() ? { ownerEmail: ownerEmail.trim().toLowerCase() } : {}),
      }),
    onSuccess: (result) => {
      onClose()
      setName('')
      setSlug('')
      setOwnerEmail('')
      setNameError(null)
      provision.reset()
      void queryClient.invalidateQueries({ queryKey: queryKeys.platformList })
      void queryClient.invalidateQueries({ queryKey: queryKeys.platformStats })
      toast.push(t('platform.provision.done', { name: result.instance.name }), 'success')
    },
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (name.trim().length < 2) {
      setNameError(t('platform.provision.nameError'))
      return
    }
    setNameError(null)
    provision.mutate()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('platform.provision.title')}
      description={t('platform.provision.description')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form={formId} loading={provision.isPending}>
            {t('platform.provision.submit')}
          </Button>
        </>
      }
    >
      <form id={formId} className="space-y-4" onSubmit={submit}>
        <Field label={t('platform.provision.name')} required error={nameError ?? undefined}>
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Nordwind Logistics" />
        </Field>
        <Field label={t('platform.provision.slug')} hint={t('platform.provision.slugHint')}>
          <Input
            value={slug}
            onChange={(event) => setSlug(event.target.value)}
            placeholder="nordwind"
            spellCheck={false}
            className="font-mono"
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('platform.provision.plan')}>
            <Select value={plan} onChange={(event) => setPlan(event.target.value as Plan)}>
              {PLANS.map((option) => (
                <option key={option} value={option}>
                  {planLabel(option)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('platform.provision.region')}>
            <Select value={region} onChange={(event) => setRegion(event.target.value)}>
              {REGIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('platform.provision.locale')}>
            <Select value={locale} onChange={(event) => setLocale(event.target.value)}>
              {SUPPORTED_LOCALES.map((option) => (
                <option key={option} value={option}>
                  {LOCALE_NAMES[option]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('platform.provision.timezone')}>
            <Select value={timezone} onChange={(event) => setTimezone(event.target.value)}>
              {TIMEZONES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={t('platform.provision.isolation')} hint={t('platform.provision.isolationHint')}>
          <Select value={isolation} onChange={(event) => setIsolation(event.target.value as IsolationMode)}>
            {ISOLATIONS.map((option) => (
              <option key={option} value={option}>
                {isolationLabel(option)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('platform.provision.ownerEmail')} hint={t('platform.provision.ownerEmailHint')}>
          <Input
            value={ownerEmail}
            onChange={(event) => setOwnerEmail(event.target.value)}
            placeholder="admin@nordwind.example"
            inputMode="email"
          />
        </Field>
        {provision.error ? <ErrorNotice message={provision.error.message} /> : null}
      </form>
    </Modal>
  )
}

/* ------------------------------------------------------------------ *
 * Manage one instance
 * ------------------------------------------------------------------ */

function ManageModal({ target, onClose }: { target: FleetInstance | null; onClose: () => void }) {
  const { t } = useI18n()
  const toast = useToast()
  const queryClient = useQueryClient()
  const formId = `manage-${target?.id ?? 'none'}`

  const [plan, setPlan] = useState<Plan>('starter')
  const [status, setStatus] = useState<OrgStatus>('active')
  const [region, setRegion] = useState(REGIONS[0]!)
  const [limits, setLimits] = useState<OrgLimits>(NO_LIMITS)
  const [features, setFeatures] = useState<OrgFeatures>(NO_FEATURES)
  const [suspendAck, setSuspendAck] = useState(false)

  const detail = useQuery({
    queryKey: queryKeys.platformInstance(target?.id ?? 'none'),
    queryFn: () => platform.detail(target!.id),
    enabled: target !== null,
  })

  useEffect(() => {
    if (!target) return
    setPlan(target.plan)
    setStatus(target.status)
    setRegion(target.dataRegion)
    setLimits(target.limits)
    setSuspendAck(false)
  }, [target])

  useEffect(() => {
    const loaded = detail.data?.instance
    if (!loaded) return
    setPlan(loaded.plan)
    setStatus(loaded.status)
    setRegion(loaded.dataRegion)
    setLimits(loaded.limits ?? target?.limits ?? NO_LIMITS)
    setFeatures(loaded.features ?? target?.features ?? NO_FEATURES)
    setSuspendAck(false)
  }, [detail.data, target])

  const suspending = target !== null && status !== target.status && status === 'suspended'
  const blocking = suspending && !suspendAck

  const save = useMutation({
    mutationFn: () => platform.update(target!.id, { plan, status, dataRegion: region, limits, features }),
    onSuccess: () => {
      onClose()
      save.reset()
      void queryClient.invalidateQueries({ queryKey: queryKeys.platformList })
      void queryClient.invalidateQueries({ queryKey: queryKeys.platformStats })
      void queryClient.invalidateQueries({ queryKey: queryKeys.platformInstance(target!.id) })
      toast.push(t('platform.updated'), 'success')
    },
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (blocking) return
    save.mutate()
  }

  return (
    <Modal
      open={target !== null}
      onClose={onClose}
      size="lg"
      title={t('platform.edit.title')}
      description={target ? `${target.name} · ${target.slug}` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant={suspending ? 'danger' : 'primary'}
            type="submit"
            form={formId}
            loading={save.isPending}
            disabled={blocking}
          >
            {save.isPending ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      {target === null ? null : detail.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : (
        <form id={formId} className="space-y-5" onSubmit={submit}>
          {detail.error ? (
            <ErrorNotice
              message={t('platform.edit.loadError', { message: detail.error.message })}
              onRetry={() => void detail.refetch()}
            />
          ) : null}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t('platform.edit.plan')} hint={t('platform.edit.planHint')}>
              <Select
                value={plan}
                onChange={(event) => {
                  const nextPlan = event.target.value as Plan
                  setPlan(nextPlan)
                  const catalog = detail.data?.planCatalog
                  if (catalog?.limits?.[nextPlan]) setLimits(catalog.limits[nextPlan])
                  if (catalog?.features?.[nextPlan]) setFeatures(catalog.features[nextPlan])
                }}
              >
                {PLANS.map((option) => (
                  <option key={option} value={option}>
                    {planLabel(option)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('platform.edit.status')} hint={t('platform.edit.statusHint')}>
              <Select value={status} onChange={(event) => setStatus(event.target.value as OrgStatus)}>
                {(['active', 'suspended', 'closed'] as const).map((option) => (
                  <option key={option} value={option}>
                    {orgStatusLabel(option)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('platform.edit.region')}>
              <Select value={region} onChange={(event) => setRegion(event.target.value)}>
                {(REGIONS.includes(region) ? REGIONS : [region, ...REGIONS]).map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {suspending ? (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
              <p className="text-sm font-semibold text-amber-200">{t('platform.suspend.title')}</p>
              <p className="mt-1 text-xs leading-relaxed text-amber-100/80">
                {t('platform.suspend.body', { count: formatNumber(target.usage.members) })}
              </p>
              <Checkbox
                className="mt-3"
                checked={suspendAck}
                onChange={(event) => setSuspendAck(event.target.checked)}
                label={t('platform.suspend.acknowledge')}
              />
            </div>
          ) : null}

          <div>
            <p className="mb-2 text-xs font-medium tracking-wide text-muted uppercase">
              {t('platform.edit.limits')}
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              {LIMIT_FIELDS.map((field) => (
                <Field key={field.key} label={t(field.labelKey)}>
                  <Input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    value={limits[field.key]}
                    onChange={(event) =>
                      setLimits((value) => ({ ...value, [field.key]: Number(event.target.value) }))
                    }
                  />
                </Field>
              ))}
            </div>
          </div>

          <div>
            <p className="mb-2 text-xs font-medium tracking-wide text-muted uppercase">
              {t('platform.edit.features')}
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {FEATURE_FIELDS.map((field) => (
                <Toggle
                  key={field.key}
                  checked={features[field.key]}
                  onChange={(next) => setFeatures((value) => ({ ...value, [field.key]: next }))}
                  label={t(field.labelKey)}
                  description={t(field.descriptionKey)}
                />
              ))}
            </div>
          </div>

          {save.error ? <ErrorNotice message={save.error.message} /> : null}
        </form>
      )}
    </Modal>
  )
}

/* ------------------------------------------------------------------ *
 * Erasure
 * ------------------------------------------------------------------ */

function PurgeModal({ target, onClose }: { target: FleetInstance | null; onClose: () => void }) {
  const { t } = useI18n()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [typed, setTyped] = useState('')

  useEffect(() => {
    setTyped('')
  }, [target])

  const purge = useMutation({
    mutationFn: (id: string) => platform.purge(id),
    onSuccess: () => {
      onClose()
      void queryClient.invalidateQueries({ queryKey: queryKeys.platformList })
      void queryClient.invalidateQueries({ queryKey: queryKeys.platformStats })
      void queryClient.invalidateQueries({ queryKey: queryKeys.platformJobs })
      toast.push(t('platform.purge.done'), 'success')
    },
  })

  const confirmed = target !== null && typed.trim().toLowerCase() === target.slug

  return (
    <Modal
      open={target !== null}
      onClose={onClose}
      size="sm"
      title={t('platform.purge.title')}
      description={target ? target.name : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={!confirmed}
            loading={purge.isPending}
            onClick={() => target && purge.mutate(target.id)}
          >
            {t('platform.purge.confirm')}
          </Button>
        </>
      }
    >
      {target === null ? null : (
        <div className="space-y-4">
          <div className="rounded-xl border border-critical/50 bg-critical/10 p-4">
            <p className="text-sm font-semibold text-critical">{t('platform.purge.warning')}</p>
            <p className="mt-1 text-xs leading-relaxed text-ink">
              {t('platform.purge.body', { count: formatNumber(target.usage.inspections) })}
            </p>
          </div>
          <Field label={t('platform.purge.typeLabel', { slug: target.slug })}>
            <Input
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              placeholder={target.slug}
              spellCheck={false}
              autoComplete="off"
              className="font-mono"
            />
          </Field>
          {purge.error ? <ErrorNotice message={purge.error.message} /> : null}
        </div>
      )}
    </Modal>
  )
}

/* ------------------------------------------------------------------ *
 * Job queue
 * ------------------------------------------------------------------ */

function JobsCard() {
  const { t } = useI18n()
  const toast = useToast()
  const queryClient = useQueryClient()

  const jobs = useQuery({ queryKey: queryKeys.platformJobs, queryFn: () => platform.jobs() })
  const rows = jobs.data?.jobs ?? []

  const retry = useMutation({
    mutationFn: (id: string) => platform.retryJob(id),
    onSuccess: (_result, id) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.platformJobs })
      void queryClient.invalidateQueries({ queryKey: queryKeys.platformStats })
      toast.push(t('platform.job.retried', { id }), 'success')
    },
    onError: (error) => toast.push(t('platform.actionError', { message: error.message }), 'error'),
  })

  return (
    <Card>
      <CardHeader title={t('platform.jobs.title')} subtitle={t('platform.jobs.subtitle')} />
      {jobs.isLoading ? (
        <div className="divide-y divide-edge">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="space-y-2 px-5 py-4">
              <Skeleton className="h-3.5 w-1/3" />
              <Skeleton className="h-3 w-2/3" />
            </div>
          ))}
        </div>
      ) : jobs.error ? (
        <div className="p-4">
          <ErrorNotice
            message={t('platform.jobs.loadError', { message: jobs.error.message })}
            onRetry={() => void jobs.refetch()}
            retryLabel={t('common.tryAgain')}
          />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState title={t('platform.jobs.empty')} description={t('platform.jobs.emptyBody')} />
      ) : (
        <ul className="divide-y divide-edge">
          {rows.map((job) => (
            <li key={job.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm text-ink">{job.kind}</span>
                  <Badge className={JOB_STATUS_STYLE[job.status] ?? 'border-edge bg-raised text-muted'}>
                    {t(JOB_STATUS_KEY[job.status] ?? 'platform.job.pending')}
                  </Badge>
                  <span className="num text-[11px] text-faint">
                    {t('platform.jobs.attempts', { count: job.attempts })}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-faint">
                  {job.id} · {formatRelative(job.createdAt)}
                </p>
                {job.lastError ? (
                  <p className="mt-1 break-words text-xs text-amber-300">{job.lastError}</p>
                ) : null}
              </div>
              {job.status === 'failed' || job.status === 'cancelled' ? (
                <Button size="sm" loading={retry.isPending} onClick={() => retry.mutate(job.id)} className="shrink-0">
                  {t('platform.job.retry')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
