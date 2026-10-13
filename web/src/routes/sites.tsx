import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, qs } from '../lib/api'
import { queryKeys } from '../lib/query'
import { useSession } from '../lib/session'
import { translate, useI18n } from '../lib/i18n'
import { complianceColor, formatPct } from '../lib/format'
import { complianceBarClass } from '../components/charts'
import { QrCode, QrLabel, useQrTarget } from '../components/qr'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  EmptyState,
  Field,
  Input,
  LoadingBlock,
  Modal,
  PageHeader,
  Progress,
  Select,
  Skeleton,
  Stat,
  Textarea,
  Toggle,
  cn,
  useToast,
} from '../components/ui'
import type { Site } from '../lib/types'

interface SiteQr {
  token: string
  url: string
  site: { id: string; name: string; code: string }
}

type SortKey = 'name' | 'code' | 'region' | 'inspections' | 'openIssues' | 'compliance'
type SortDir = 'asc' | 'desc'

interface SiteFormValues {
  name: string
  code: string
  address: string
  region: string
  contactName: string
  notes: string
  isActive: boolean
}

const emptyForm: SiteFormValues = {
  name: '',
  code: '',
  address: '',
  region: '',
  contactName: '',
  notes: '',
  isActive: true,
}

const CODE_PATTERN = /^[A-Za-z0-9_-]+$/

const SORT_OPTIONS: { id: SortKey; labelKey: string }[] = [
  { id: 'name', labelKey: 'sites.sort.name' },
  { id: 'code', labelKey: 'sites.sort.code' },
  { id: 'region', labelKey: 'sites.sort.region' },
  { id: 'inspections', labelKey: 'sites.col.inspections' },
  { id: 'openIssues', labelKey: 'sites.col.open' },
  { id: 'compliance', labelKey: 'sites.col.compliance' },
]

const iconPaths = {
  qr: 'M4 4h6v6H4V4Zm10 0h6v6h-6V4ZM4 14h6v6H4v-6Zm10 3h3v3h-3v-3Zm4-3h2v2h-2v-2Z',
  pencil: 'M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3Z',
  box: 'M4 8l8-4 8 4v8l-8 4-8-4V8Zm0 0l8 4m0 0l8-4m-8 4v8',
  trash: 'M4 7h16M9 7V5h6v2m-8 0 1 13h8l1-13',
  print: 'M7 9V4h10v5M7 18H5v-6h14v6h-2M8 14h8v6H8v-6Z',
} as const

function Icon({ path, className }: { path: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className={cn('size-4', className)}>
      <path d={path} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function IconAction({
  label,
  onClick,
  disabled,
  danger,
  children,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  danger?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'inline-flex size-9 items-center justify-center rounded-lg text-faint transition-colors hover:bg-raised hover:text-ink disabled:pointer-events-none disabled:opacity-40',
        danger && 'hover:text-rose-300',
      )}
    >
      {children}
    </button>
  )
}

function toForm(site: Site): SiteFormValues {
  return {
    name: site.name,
    code: site.code,
    address: site.address ?? '',
    region: site.region ?? '',
    contactName: site.contactName ?? '',
    notes: site.notes ?? '',
    isActive: site.isActive,
  }
}

/** Validation messages come from the dictionary, not from string literals here. */
function validateForm(values: SiteFormValues): Record<string, string> {
  const errors: Record<string, string> = {}
  if (values.name.trim().length < 2) errors.name = translate('sites.form.errorName')
  const code = values.code.trim()
  if (code.length < 2 || code.length > 20) errors.code = translate('sites.form.errorCodeLength')
  else if (!CODE_PATTERN.test(code)) errors.code = translate('sites.form.errorCodeChars')
  return errors
}

function compareSites(a: Site, b: Site, key: SortKey): number {
  switch (key) {
    case 'code':
      return a.code.localeCompare(b.code)
    case 'region':
      return (a.region ?? '~').localeCompare(b.region ?? '~')
    case 'inspections':
      return (a.stats?.inspections ?? 0) - (b.stats?.inspections ?? 0)
    case 'openIssues':
      return (a.stats?.openIssues ?? 0) - (b.stats?.openIssues ?? 0)
    case 'compliance':
      return (a.stats?.compliance ?? -1) - (b.stats?.compliance ?? -1)
    default:
      return a.name.localeCompare(b.name)
  }
}

export default function SitesPage() {
  const { isAdmin } = useSession()
  const { t } = useI18n()
  const toast = useToast()
  const queryClient = useQueryClient()

  const [search, setSearch] = useState('')
  const [includeArchived, setIncludeArchived] = useState(false)
  const [sortKey, setSortKey] = useState<SortKey>('name')
  const [sortDir, setSortDir] = useState<SortDir>('asc')
  const [form, setForm] = useState<{ mode: 'create' } | { mode: 'edit'; site: Site } | null>(null)
  const [qrSite, setQrSite] = useState<Site | null>(null)
  const [removing, setRemoving] = useState<Site | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [sheetIds, setSheetIds] = useState<string[]>([])
  const [sheetView, setSheetView] = useState<'pick' | 'labels'>('pick')

  const params = { includeArchived }
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: queryKeys.sites(params),
    queryFn: () => api.get<{ sites: Site[] }>(`/api/sites${qs(params)}`),
    placeholderData: (previous) => previous,
  })
  const sites = data?.sites ?? []

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase()
    const filtered = needle
      ? sites.filter((site) =>
          [site.name, site.code, site.region, site.contactName, site.address]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(needle),
        )
      : sites
    const direction = sortDir === 'asc' ? 1 : -1
    return [...filtered].sort((a, b) => direction * compareSites(a, b, sortKey))
  }, [sites, search, sortKey, sortDir])

  const summary = useMemo(() => {
    const active = sites.filter((site) => site.isActive).length
    let inspections = 0
    let openIssues = 0
    let complianceSum = 0
    let complianceCount = 0
    for (const site of sites) {
      inspections += site.stats?.inspections ?? 0
      openIssues += site.stats?.openIssues ?? 0
      if (site.stats?.compliance !== null && site.stats?.compliance !== undefined) {
        complianceSum += site.stats.compliance
        complianceCount += 1
      }
    }
    return {
      active,
      inspections,
      openIssues,
      compliance: complianceCount > 0 ? complianceSum / complianceCount : null,
    }
  }, [sites])

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['sites'] })

  const saveMutation = useMutation({
    mutationFn: async ({ id, values }: { id?: string; values: SiteFormValues }) => {
      const body = {
        name: values.name.trim(),
        code: values.code.trim(),
        address: values.address.trim() || null,
        region: values.region.trim() || null,
        contactName: values.contactName.trim() || null,
        notes: values.notes.trim() || null,
        ...(id ? { isActive: values.isActive } : {}),
      }
      return id
        ? api.patch<{ site: Site }>(`/api/sites/${id}`, body)
        : api.post<{ site: Site }>('/api/sites', body)
    },
    onSuccess: (result, variables) => {
      setForm(null)
      saveMutation.reset()
      void refresh()
      toast.push(
        t(variables.id ? 'sites.savedToast' : 'sites.addedToast', { name: result.site.name }),
        'success',
      )
    },
  })

  const toggleArchiveMutation = useMutation({
    mutationFn: (site: Site) =>
      api.patch<{ site: Site }>(`/api/sites/${site.id}`, { isActive: !site.isActive }),
    onSuccess: (result) => {
      void refresh()
      toast.push(
        t(result.site.isActive ? 'sites.restoredToast' : 'sites.archivedToast', { name: result.site.name }),
        'success',
      )
    },
    onError: (error) => {
      toast.push(error instanceof Error ? error.message : t('sites.saveError'), 'error')
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (site: Site) => api.delete<{ ok: boolean; archived: boolean }>(`/api/sites/${site.id}`),
    onSuccess: (result, site) => {
      setRemoving(null)
      deleteMutation.reset()
      void refresh()
      toast.push(
        result.archived ? t('sites.archivedInsteadToast', { name: site.name }) : t('sites.deletedToast', { name: site.name }),
        result.archived ? 'info' : 'success',
      )
    },
  })

  const qr = useQrTarget<SiteQr | null>(
    async () => (qrSite ? api.get<SiteQr>(`/api/sites/${qrSite.id}/qr`) : null),
    [qrSite?.id],
  )

  const sheetQuery = useQuery({
    queryKey: ['sites', 'qr-sheet', sheetIds],
    enabled: sheetOpen && sheetIds.length > 0,
    queryFn: async () => {
      const settled = await Promise.allSettled(
        sheetIds.map((id) => api.get<SiteQr>(`/api/sites/${id}/qr`)),
      )
      const labels: SiteQr[] = []
      let failed = 0
      for (const result of settled) {
        if (result.status === 'fulfilled') labels.push(result.value)
        else failed += 1
      }
      return { labels, failed }
    },
  })

  const openSheet = () => {
    setSheetIds([])
    setSheetView('pick')
    setSheetOpen(true)
  }

  const sortBy = (key: SortKey) => {
    if (key === sortKey) setSortDir((current) => (current === 'asc' ? 'desc' : 'asc'))
    else {
      setSortKey(key)
      setSortDir(key === 'inspections' || key === 'openIssues' || key === 'compliance' ? 'desc' : 'asc')
    }
  }

  const sortHeader = (key: SortKey, label: string, className?: string) => (
    <th className={cn('px-5 py-3 text-start font-medium', className)}>
      <button
        type="button"
        onClick={() => sortBy(key)}
        className={cn(
          'inline-flex items-center gap-1 uppercase transition-colors hover:text-ink',
          sortKey === key ? 'text-ink' : 'text-faint',
        )}
      >
        {label}
        <span className={cn('text-[9px]', sortKey === key ? 'text-brand' : 'text-transparent')}>
          {sortDir === 'asc' ? '▲' : '▼'}
        </span>
      </button>
    </th>
  )

  /** Three-up stat block used inside the mobile card. */
  const statsBlock = (site: Site) => {
    const compliance = site.stats?.compliance ?? null
    const openIssues = site.stats?.openIssues ?? 0
    return (
      <div className="grid grid-cols-3 gap-2 rounded-xl bg-raised/60 p-3">
        <div className="min-w-0">
          <p className="truncate text-[10px] tracking-wider text-faint uppercase">{t('sites.col.inspections')}</p>
          <p className="num mt-0.5 text-sm text-ink">{site.stats?.inspections ?? 0}</p>
        </div>
        <div className="min-w-0">
          <p className="truncate text-[10px] tracking-wider text-faint uppercase">{t('sites.col.open')}</p>
          <p className={cn('num mt-0.5 text-sm', openIssues > 0 ? 'text-rose-300' : 'text-ink')}>
            {openIssues}
          </p>
        </div>
        <div className="min-w-0">
          <p className="truncate text-[10px] tracking-wider text-faint uppercase">{t('sites.col.compliance')}</p>
          <p className={cn('num mt-0.5 text-sm', complianceColor(compliance))}>
            {formatPct(compliance, 1)}
          </p>
        </div>
      </div>
    )
  }

  const actions = (site: Site, layout: 'row' | 'stacked') => {
    const busy = toggleArchiveMutation.isPending && toggleArchiveMutation.variables?.id === site.id
    if (layout === 'stacked') {
      return (
        <div className="grid grid-cols-2 gap-2 border-t border-edge pt-3">
          <Button size="sm" icon={<Icon path={iconPaths.qr} />} onClick={() => setQrSite(site)}>
            {t('sites.action.qr')}
          </Button>
          <Button size="sm" icon={<Icon path={iconPaths.pencil} />} onClick={() => setForm({ mode: 'edit', site })}>
            {t('sites.action.edit')}
          </Button>
          <Button
            size="sm"
            icon={<Icon path={iconPaths.box} />}
            loading={busy}
            onClick={() => toggleArchiveMutation.mutate(site)}
          >
            {t(site.isActive ? 'sites.action.archive' : 'sites.action.restore')}
          </Button>
          {isAdmin ? (
            <Button
              size="sm"
              variant="danger"
              icon={<Icon path={iconPaths.trash} />}
              onClick={() => setRemoving(site)}
            >
              {t('sites.action.delete')}
            </Button>
          ) : null}
        </div>
      )
    }
    return (
      <div className="flex items-center justify-end gap-0.5">
        <IconAction label={t('sites.action.qr')} onClick={() => setQrSite(site)}>
          <Icon path={iconPaths.qr} />
        </IconAction>
        <IconAction label={t('sites.action.editAria')} onClick={() => setForm({ mode: 'edit', site })}>
          <Icon path={iconPaths.pencil} />
        </IconAction>
        <IconAction
          label={t(site.isActive ? 'sites.action.archiveAria' : 'sites.action.restoreAria')}
          disabled={busy}
          onClick={() => toggleArchiveMutation.mutate(site)}
        >
          <Icon path={iconPaths.box} />
        </IconAction>
        {isAdmin ? (
          <IconAction label={t('sites.action.deleteAria')} danger onClick={() => setRemoving(site)}>
            <Icon path={iconPaths.trash} />
          </IconAction>
        ) : null}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('sites.title')}
        subtitle={
          <span className="text-muted">
            {t('sites.subtitle', { count: sites.length, active: summary.active })}
          </span>
        }
        action={
          <>
            <Button icon={<Icon path={iconPaths.print} />} onClick={openSheet}>
              {t('sites.labelSheet')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                saveMutation.reset()
                setForm({ mode: 'create' })
              }}
            >
              {t('sites.add')}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label={t('sites.stat.active')}
          value={summary.active}
          hint={includeArchived ? t('sites.stat.ofTotal', { count: sites.length }) : t('sites.stat.archivedHidden')}
          tone="brand"
        />
        <Stat
          label={t('sites.stat.inspections')}
          value={summary.inspections}
          hint={t('sites.stat.acrossAll')}
        />
        <Stat
          label={t('sites.stat.openActions')}
          value={summary.openIssues}
          hint={t(summary.openIssues > 0 ? 'sites.stat.needsFollowUp' : 'sites.stat.nothingOpen')}
          tone={summary.openIssues > 0 ? 'fail' : 'pass'}
        />
        <Stat
          label={t('sites.stat.avgCompliance')}
          value={formatPct(summary.compliance, 1)}
          hint={t('sites.stat.meanOfAverages')}
          tone={
            summary.compliance === null ? 'default' : summary.compliance >= 85 ? 'pass' : 'warn'
          }
        />
      </div>

      <Card>
        <CardHeader
          title={t('sites.cardTitle')}
          subtitle={t('sites.cardSubtitle')}
          action={
            isFetching && !isLoading ? (
              <span className="text-[11px] text-faint">{t('common.updating')}</span>
            ) : (
              <span className="num text-[11px] text-faint">
                {t('sites.shown', { count: rows.length })}
              </span>
            )
          }
        />

        <div className="grid gap-3 border-b border-edge p-4 sm:grid-cols-[1fr_auto_auto] sm:items-center">
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('sites.searchPlaceholder')}
            aria-label={t('sites.searchPlaceholder')}
            inputMode="search"
          />
          <Select
            value={sortKey}
            onChange={(event) => setSortKey(event.target.value as SortKey)}
            aria-label={t('sites.sortAria')}
            className="sm:w-48"
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {t('sites.sortPrefix', { field: t(option.labelKey) })}
              </option>
            ))}
          </Select>
          <div className="sm:w-52">
            <Toggle
              checked={includeArchived}
              onChange={(value) => setIncludeArchived(value)}
              label={t('sites.includeArchived')}
            />
          </div>
        </div>

        {isLoading ? (
          <div className="divide-y divide-edge">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="flex items-center gap-4 px-5 py-4">
                <Skeleton className="h-9 w-9" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3.5 w-2/5" />
                  <Skeleton className="h-3 w-1/4" />
                </div>
                <Skeleton className="hidden h-3 w-16 sm:block" />
                <Skeleton className="hidden h-3 w-16 md:block" />
                <Skeleton className="h-1.5 w-24" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="m-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3">
            <p className="text-sm text-rose-100">{t('sites.loadError', { message: error.message })}</p>
            <Button size="sm" className="mt-3" onClick={() => void refetch()}>
              {t('common.tryAgain')}
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            title={t(search ? 'sites.empty.noMatch' : sites.length === 0 ? 'sites.empty.none' : 'sites.empty.noActive')}
            description={t(search ? 'sites.empty.noMatchBody' : 'sites.empty.noneBody')}
            action={
              search ? (
                <Button
                  onClick={() => {
                    setSearch('')
                    setIncludeArchived(true)
                  }}
                >
                  {t('common.clearFilters')}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  onClick={() => {
                    saveMutation.reset()
                    setForm({ mode: 'create' })
                  }}
                >
                  {t('sites.addFirst')}
                </Button>
              )
            }
          />
        ) : (
          <>
            {/* Desktop: table */}
            <table className="hidden w-full table-fixed lg:table">
              <thead className="border-b border-edge text-[11px]">
                <tr>
                  {sortHeader('name', t('sites.col.site'), 'w-[24%]')}
                  {sortHeader('code', t('sites.col.code'), 'w-[10%]')}
                  {sortHeader('region', t('sites.col.region'), 'w-[13%]')}
                  <th className="w-[15%] px-5 py-3 text-start font-medium text-faint uppercase">
                    {t('sites.col.contact')}
                  </th>
                  {sortHeader('inspections', t('sites.col.inspections'), 'w-[9%]')}
                  {sortHeader('openIssues', t('sites.col.open'), 'w-[8%]')}
                  {sortHeader('compliance', t('sites.col.compliance'), 'w-[10%]')}
                  <th className="w-[11%] px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {rows.map((site) => (
                  <tr key={site.id} className="transition-colors hover:bg-raised/40">
                    <td className="px-5 py-3.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-sm font-medium text-ink">{site.name}</span>
                        {!site.isActive ? (
                          <Badge className="border-edge bg-overlay text-faint">{t('sites.badgeArchived')}</Badge>
                        ) : null}
                      </div>
                      {site.address ? (
                        <p className="mt-0.5 truncate text-[11px] text-faint">{site.address}</p>
                      ) : null}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-muted">{site.code}</td>
                    <td className="px-5 py-3.5 text-xs text-muted">
                      <span className="truncate">{site.region ?? '—'}</span>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-muted">
                      <span className="truncate">{site.contactName ?? '—'}</span>
                    </td>
                    <td className="num px-5 py-3.5 text-xs text-muted">
                      {site.stats?.inspections ?? 0}
                    </td>
                    <td
                      className={cn(
                        'num px-5 py-3.5 text-xs',
                        (site.stats?.openIssues ?? 0) > 0 ? 'text-rose-300' : 'text-faint',
                      )}
                    >
                      {site.stats?.openIssues ?? 0}
                    </td>
                    <td className="px-5 py-3.5">
                      <p className={cn('num text-sm', complianceColor(site.stats?.compliance ?? null))}>
                        {formatPct(site.stats?.compliance ?? null, 1)}
                      </p>
                      <Progress
                        value={site.stats?.compliance ?? 0}
                        className="mt-1.5"
                        barClassName={complianceBarClass(site.stats?.compliance ?? null)}
                      />
                    </td>
                    <td className="px-3 py-3.5">{actions(site, 'row')}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Mobile: stacked cards */}
            <ul className="divide-y divide-edge lg:hidden">
              {rows.map((site) => (
                <li key={site.id} className="space-y-3 p-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-ink">{site.name}</span>
                      {!site.isActive ? (
                        <Badge className="border-edge bg-overlay text-faint">{t('sites.badgeArchived')}</Badge>
                      ) : null}
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-faint">
                      {site.code}
                      {site.region ? ` · ${site.region}` : ''}
                    </p>
                  </div>
                  {site.contactName || site.address ? (
                    <p className="truncate text-xs text-muted">
                      {site.contactName ?? '—'}
                      {site.address ? ` · ${site.address}` : ''}
                    </p>
                  ) : null}
                  {statsBlock(site)}
                  {actions(site, 'stacked')}
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      {form ? (
        <SiteFormModal
          mode={form.mode}
          initial={form.mode === 'edit' ? toForm(form.site) : emptyForm}
          busy={saveMutation.isPending}
          error={saveMutation.isError ? saveMutation.error : null}
          fieldErrors={
            saveMutation.error instanceof ApiError ? saveMutation.error.fieldErrors() : {}
          }
          onSubmit={(values) => saveMutation.mutate({ id: form.mode === 'edit' ? form.site.id : undefined, values })}
          onClose={() => {
            saveMutation.reset()
            setForm(null)
          }}
        />
      ) : null}

      {qrSite ? (
        qr.loading ? (
          <Modal open onClose={() => setQrSite(null)} title={t('sites.action.qr')} description={qrSite.name}>
            <LoadingBlock label={t('sites.sheet.preparing')} />
          </Modal>
        ) : qr.data ? (
          <QrLabel
            value={qr.data.url}
            title={qr.data.site.name}
            subtitle={`Code ${qr.data.site.code}${qrSite.region ? ` · ${qrSite.region}` : ''}`}
            onClose={() => setQrSite(null)}
          />
        ) : (
          <Modal
            open
            onClose={() => setQrSite(null)}
            title={t('sites.labelUnavailable')}
            description={qrSite.name}
            footer={
              <Button variant="primary" onClick={() => setQrSite(null)}>
                {t('common.close')}
              </Button>
            }
          >
            <p className="text-sm text-muted">{t('sites.labelUnavailableBody')}</p>
          </Modal>
        )
      ) : null}

      {removing ? (
        <Modal
          open
          onClose={() => {
            deleteMutation.reset()
            setRemoving(null)
          }}
          title={t('sites.deleteTitle')}
          description={removing.name}
          size="sm"
          footer={
            <>
              <Button
                variant="ghost"
                onClick={() => {
                  deleteMutation.reset()
                  setRemoving(null)
                }}
              >
                {t('common.cancel')}
              </Button>
              <Button
                variant="danger"
                loading={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate(removing)}
              >
                {t('sites.action.delete')}
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">{t('sites.deleteBody', { name: removing.name, code: removing.code })}</p>
          {deleteMutation.isError ? (
            <p className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {deleteMutation.error instanceof Error
                ? deleteMutation.error.message
                : t('sites.deleteError')}
            </p>
          ) : null}
          <p className="mt-3 text-xs text-faint">{t('sites.deleteFootnote')}</p>
        </Modal>
      ) : null}

      <Modal
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={t('sites.sheet.title')}
        description={t('sites.sheet.description')}
        size="lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => setSheetOpen(false)}>
              {t('common.close')}
            </Button>
            {sheetView === 'labels' ? (
              <Button variant="secondary" onClick={() => setSheetView('pick')}>
                {t('sites.sheet.changeSelection')}
              </Button>
            ) : null}
            <Button
              variant="primary"
              icon={<Icon path={iconPaths.print} />}
              disabled={!sheetQuery.data?.labels.length}
              onClick={() => window.print()}
            >
              {sheetQuery.data?.labels.length
                ? t('sites.sheet.printCount', { count: sheetQuery.data.labels.length })
                : t('sites.sheet.print')}
            </Button>
          </>
        }
      >
        {sheetView === 'pick' ? (
          <div className="space-y-3">
            <p className="text-xs text-muted">{t('sites.sheet.intro')}</p>
            <ul className="max-h-72 divide-y divide-edge overflow-y-auto rounded-xl border border-edge">
              {sites.length === 0 ? (
                <li className="px-4 py-6 text-center text-xs text-faint">{t('sites.sheet.nothingToLabel')}</li>
              ) : (
                sites.map((site) => (
                  <li key={site.id} className="px-3 py-2.5">
                    <Checkbox
                      checked={sheetIds.includes(site.id)}
                      onChange={(event) =>
                        setSheetIds((current) =>
                          event.target.checked
                            ? [...current, site.id]
                            : current.filter((id) => id !== site.id),
                        )
                      }
                      label={
                        <span className="flex items-center gap-2">
                          <span className="truncate text-sm text-ink">{site.name}</span>
                          <span className="font-mono text-[11px] text-faint">{site.code}</span>
                        </span>
                      }
                    />
                  </li>
                ))
              )}
            </ul>
            <Button
              variant="primary"
              block
              disabled={sheetIds.length === 0}
              onClick={() => setSheetView('labels')}
            >
              {t(sheetIds.length > 0 ? 'sites.sheet.showLabels' : 'sites.sheet.showLabelsNone', {
                count: sheetIds.length,
              })}
            </Button>
          </div>
        ) : sheetQuery.isLoading || !sheetQuery.data ? (
          <LoadingBlock label={t('sites.sheet.building')} />
        ) : sheetQuery.data.labels.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">{t('sites.sheet.noneBuilt')}</p>
        ) : (
          <div className="space-y-3">
            {sheetQuery.data.failed > 0 ? (
              <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                {t('sites.sheet.failed', { count: sheetQuery.data.failed })}
              </p>
            ) : null}
            <div className="print-block grid grid-cols-2 gap-3 rounded-xl bg-white/5 p-3 sm:grid-cols-3">
              {sheetQuery.data.labels.map((label) => (
                <div
                  key={label.url}
                  className="print-block flex flex-col items-center gap-1.5 rounded-xl border border-edge bg-white p-4 text-center text-canvas"
                >
                  <p className="text-[10px] font-bold tracking-[0.2em] uppercase">OpenSafety</p>
                  <QrCode value={label.url} size={104} />
                  <p className="line-clamp-2 text-xs font-semibold">{label.site.name}</p>
                  <p className="font-mono text-[10px] text-canvas/60">{label.site.code}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}

function SiteFormModal({
  mode,
  initial,
  busy,
  error,
  fieldErrors,
  onSubmit,
  onClose,
}: {
  mode: 'create' | 'edit'
  initial: SiteFormValues
  busy: boolean
  error: Error | null
  fieldErrors: Record<string, string>
  onSubmit: (values: SiteFormValues) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const [values, setValues] = useState<SiteFormValues>(initial)
  const [touched, setTouched] = useState(false)

  const set = (patch: Partial<SiteFormValues>) => setValues((current) => ({ ...current, ...patch }))
  const localErrors = touched ? validateForm(values) : {}
  const errors: Record<string, string> = { ...localErrors, ...fieldErrors }
  const close = () => {
    if (!busy) onClose()
  }

  const submit = (event?: FormEvent) => {
    event?.preventDefault()
    setTouched(true)
    if (Object.keys(validateForm(values)).length > 0) return
    onSubmit(values)
  }

  return (
    <Modal
      open
      onClose={close}
      title={t(mode === 'edit' ? 'sites.form.editTitle' : 'sites.form.addTitle')}
      description={t(mode === 'edit' ? 'sites.form.editDescription' : 'sites.form.addDescription')}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => submit()}>
            {t(mode === 'edit' ? 'sites.form.saveChanges' : 'sites.add')}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        {error ? (
          <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {error.message}
          </p>
        ) : null}

        <Field label={t('sites.form.name')} required error={errors.name}>
          <Input
            value={values.name}
            onChange={(event) => set({ name: event.target.value })}
            placeholder={t('sites.form.namePlaceholder')}
            autoComplete="off"
            autoFocus
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('sites.form.code')}
            required
            error={errors.code}
            hint={t('sites.form.codeHint')}
          >
            <Input
              value={values.code}
              onChange={(event) => set({ code: event.target.value.toUpperCase() })}
              placeholder="RIV-01"
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
            />
          </Field>
          <Field label={t('sites.form.region')}>
            <Input
              value={values.region}
              onChange={(event) => set({ region: event.target.value })}
              placeholder={t('sites.form.regionPlaceholder')}
              autoComplete="off"
            />
          </Field>
        </div>

        <Field label={t('sites.form.address')}>
          <Input
            value={values.address}
            onChange={(event) => set({ address: event.target.value })}
            placeholder={t('sites.form.addressPlaceholder')}
            autoComplete="off"
          />
        </Field>

        <Field label={t('sites.form.contact')}>
          <Input
            value={values.contactName}
            onChange={(event) => set({ contactName: event.target.value })}
            placeholder={t('sites.form.contactPlaceholder')}
            autoComplete="off"
          />
        </Field>

        <Field label={t('sites.form.notes')} hint={t('sites.form.notesHint')}>
          <Textarea
            value={values.notes}
            onChange={(event) => set({ notes: event.target.value })}
            rows={3}
            placeholder={t('sites.form.notesPlaceholder')}
          />
        </Field>

        {mode === 'edit' ? (
          <Toggle
            checked={values.isActive}
            onChange={(value) => set({ isActive: value })}
            label={t('sites.form.active')}
            description={t('sites.form.activeDesc')}
          />
        ) : null}
      </form>
    </Modal>
  )
}
