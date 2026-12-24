import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, qs } from '../lib/api'
import { queryKeys } from '../lib/query'
import { useSession } from '../lib/session'
import { withTenantQuery } from '../lib/tenant'
import { useI18n } from '../lib/i18n'
import { useLiveEvents } from '../lib/live'
import {
  formatDuration,
  formatPct,
  formatRelative,
  statusLabel,
  complianceColor,
  roleLabel,
} from '../lib/format'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Progress,
  Select,
  Skeleton,
  Tabs,
  Textarea,
  cn,
  useToast,
} from '../components/ui'
import type { Inspection, Site, TemplateSummary, User } from '../lib/types'

interface InspectionListResponse {
  inspections: Inspection[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

type StatusFilter = 'all' | 'in_progress' | 'submitted' | 'closed'

const statusStyle: Record<string, string> = {
  draft: 'border-slate-500/30 bg-slate-500/15 text-slate-300',
  in_progress: 'border-brand/30 bg-brand/15 text-brand',
  submitted: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300',
  closed: 'border-overlay bg-overlay text-muted',
}

export default function InspectionsPage() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const queryClient = useQueryClient()
  const { user, hasPermission } = useSession()
  const canCreate = hasPermission('inspection:create')
  const canManage = hasPermission('inspection:manage')
  const { t } = useI18n()

  const [search, setSearch] = useState(params.get('q') ?? '')
  const [debouncedSearch, setDebouncedSearch] = useState(search)
  const [newOpen, setNewOpen] = useState(params.get('new') === '1')

  const status = (params.get('status') as StatusFilter) ?? 'all'
  const siteId = params.get('siteId') ?? ''
  const templateId = params.get('templateId') ?? ''
  const mine = params.get('mine') === '1'
  const failed = params.get('failed') === '1'
  const page = Number(params.get('page') ?? '1')

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search)
      if (search !== (params.get('q') ?? '')) {
        const next = new URLSearchParams(params)
        if (search) next.set('q', search)
        else next.delete('q')
        next.delete('page')
        setParams(next, { replace: true })
      }
    }, 300)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search])

  const setFilter = (key: string, value: string | null) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    if (key !== 'page') next.delete('page')
    setParams(next, { replace: true })
  }

  const listParams = useMemo(
    () => ({
      status: status === 'all' ? undefined : status,
      siteId: siteId || undefined,
      templateId: templateId || undefined,
      inspectorId: mine && user ? user.id : undefined,
      failed: failed ? '1' : undefined,
      q: debouncedSearch || undefined,
      page,
      pageSize: 20,
    }),
    [status, siteId, templateId, mine, failed, debouncedSearch, page, user],
  )

  const { data, isLoading, isFetching } = useQuery({
    queryKey: queryKeys.inspections(listParams),
    queryFn: () => api.get<InspectionListResponse>(`/api/inspections${qs(listParams)}`),
  })

  const { data: sites } = useQuery({
    queryKey: queryKeys.sites(),
    queryFn: () => api.get<{ sites: Site[] }>('/api/sites'),
  })

  const { data: templates } = useQuery({
    queryKey: queryKeys.templates(),
    queryFn: () => api.get<{ templates: TemplateSummary[] }>('/api/templates'),
  })

  // Another device just submitted something: the list is already invalidated by
  // the live hook, this only surfaces a nudge.
  const [nudge, setNudge] = useState<string | null>(null)
  useLiveEvents((event) => {
    if (event.type === 'inspection.submitted') {
      const payload = event.data as { code?: string; compliancePct?: number }
      setNudge(
        t('inspections.submittedNudge', {
          code: payload.code ?? t('inspections.anInspectionSubmitted'),
          compliance: formatPct(payload.compliancePct ?? null),
        }),
      )
      setTimeout(() => setNudge(null), 5000)
    }
  })

  const duplicate = useMutation({
    mutationFn: (id: string) => api.post<{ inspection: Inspection }>(`/api/inspections/${id}/duplicate`),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.inspections() })
      toast.push(t('inspections.reinspectionCreated'), 'success')
      navigate(`/inspections/${result.inspection.id}/run`)
    },
    onError: (error) => toast.push(error instanceof Error ? error.message : t('inspections.failed'), 'error'),
  })

  const closeInspection = useMutation({
    mutationFn: (id: string) => api.patch(`/api/inspections/${id}`, { status: 'closed' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.inspections() })
      toast.push(t('inspections.closed'), 'success')
    },
  })

  const inspections = data?.inspections ?? []
  const hasFilters =
    status !== 'all' || siteId || templateId || mine || failed || debouncedSearch

  return (
    <div>
      <PageHeader
        title={t('inspections.title')}
        subtitle={
          data ? (
            <span className="text-muted">
              {t('inspections.records', { count: data.total })}
              {isFetching ? ` · ${t('inspections.refreshing')}` : ''}
            </span>
          ) : undefined
        }
        action={
          <>
            {hasFilters ? (
              <Button
                variant="ghost"
                onClick={() => {
                  setSearch('')
                  setDebouncedSearch('')
                  setParams(new URLSearchParams(), { replace: true })
                }}
              >
                {t('common.clearFilters')}
              </Button>
            ) : null}
            {canCreate ? (
              <Button variant="primary" onClick={() => setNewOpen(true)}>
                {t('inspections.new')}
              </Button>
            ) : null}
          </>
        }
      />

      {nudge ? (
        <div className="animate-in-up mb-4 flex items-center justify-between gap-3 rounded-xl border border-brand/30 bg-brand/10 px-4 py-2.5 text-xs text-brand">
          <span>{t('dashboard.livePrefix')} {nudge}</span>
          <button type="button" onClick={() => setNudge(null)} className="text-brand/70 hover:text-brand">
            ✕
          </button>
        </div>
      ) : null}

      {/* Filters */}
      <Card className="mb-4 p-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <Tabs
            className="shrink-0"
            value={status}
            onChange={(value) => setFilter('status', value === 'all' ? null : value)}
            tabs={[
              { id: 'all', label: t('inspections.tab.all') },
              { id: 'in_progress', label: t('inspections.tab.inProgress') },
              { id: 'submitted', label: t('inspections.tab.submitted') },
              { id: 'closed', label: t('inspections.tab.closed') },
            ]}
          />

          <div className="flex flex-1 flex-wrap items-center gap-2">
            <div className="min-w-48 flex-1">
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t('inspections.searchPlaceholder')}
                className="h-9"
              />
            </div>

            <Select
              value={siteId}
              onChange={(event) => setFilter('siteId', event.target.value || null)}
              className="h-9 w-auto min-w-40"
            >
              <option value="">{t('inspections.allSites')}</option>
              {sites?.sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </Select>

            <Select
              value={templateId}
              onChange={(event) => setFilter('templateId', event.target.value || null)}
              className="h-9 w-auto min-w-40"
            >
              <option value="">{t('inspections.allTemplates')}</option>
              {templates?.templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </Select>

            <Button
              size="sm"
              variant={mine ? 'primary' : 'secondary'}
              onClick={() => setFilter('mine', mine ? null : '1')}
            >
              {t('inspections.mine')}
            </Button>
            <Button
              size="sm"
              variant={failed ? 'primary' : 'secondary'}
              onClick={() => setFilter('failed', failed ? null : '1')}
            >
              {t('inspections.criticalFails')}
            </Button>
          </div>
        </div>
      </Card>

      {/* List */}
      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-20" />
          ))}
        </div>
      ) : inspections.length === 0 ? (
        <Card>
          <EmptyState
            title={t(hasFilters ? 'inspections.empty.filtered' : 'inspections.empty.none')}
            description={t(hasFilters ? 'inspections.empty.filteredBody' : 'inspections.empty.noneBody')}
            action={
              hasFilters ? (
                <Button onClick={() => setParams(new URLSearchParams(), { replace: true })}>{t('common.clearFilters')}</Button>
              ) : canCreate ? (
                <Button variant="primary" onClick={() => setNewOpen(true)}>
                  {t('inspections.new')}
                </Button>
              ) : null
            }
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          {/* Desktop table */}
          <table className="hidden w-full text-start text-sm lg:table">
            <thead>
              <tr className="border-b border-edge text-[11px] tracking-wider text-faint uppercase">
                <th className="px-4 py-3 font-medium">{t('inspections.col.reference')}</th>
                <th className="px-4 py-3 font-medium">{t('inspections.col.inspection')}</th>
                <th className="px-4 py-3 font-medium">{t('inspections.col.site')}</th>
                <th className="px-4 py-3 font-medium">{t('inspections.col.inspector')}</th>
                <th className="px-4 py-3 font-medium">{t('inspections.col.status')}</th>
                <th className="px-4 py-3 text-end font-medium">{t('inspections.col.score')}</th>
                <th className="px-4 py-3 text-end font-medium">{t('inspections.col.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {inspections.map((inspection) => {
                const running = inspection.status === 'in_progress' || inspection.status === 'draft'
                return (
                  <tr key={inspection.id} className="transition-colors hover:bg-raised/40">
                    <td className="px-4 py-3 align-top">
                      <Link
                        to={running ? `/inspections/${inspection.id}/run` : `/inspections/${inspection.id}`}
                        className="font-mono text-xs text-brand hover:underline"
                      >
                        {inspection.code}
                      </Link>
                      <p className="mt-0.5 text-[10px] text-faint">{formatRelative(inspection.startedAt)}</p>
                    </td>
                    <td className="max-w-xs px-4 py-3 align-top">
                      <Link
                        to={running ? `/inspections/${inspection.id}/run` : `/inspections/${inspection.id}`}
                        className="block truncate text-ink hover:text-brand"
                      >
                        {inspection.title}
                      </Link>
                      <div className="mt-0.5 flex items-center gap-1.5">
                        <span className="truncate text-[11px] text-faint">
                          {inspection.templateName ?? `v${inspection.templateVersion}`}
                        </span>
                        {inspection.hasCriticalFail ? (
                          <Badge className="border-rose-500/30 bg-rose-500/15 text-rose-300">{t('inspections.critical')}</Badge>
                        ) : null}
                        {inspection.issueCount > 0 ? (
                          <span className="text-[10px] text-faint">{t('inspections.actionCount', { count: inspection.issueCount })}</span>
                        ) : null}
                      </div>
                      {running ? <Progress value={inspection.progress} className="mt-1.5 max-w-40" /> : null}
                    </td>
                    <td className="px-4 py-3 align-top">
                      <p className="truncate text-xs text-ink">{inspection.siteName}</p>
                      <p className="text-[10px] text-faint">{inspection.siteCode}</p>
                    </td>
                    <td className="px-4 py-3 align-top text-xs text-muted">{inspection.inspectorName}</td>
                    <td className="px-4 py-3 align-top">
                      <Badge className={statusStyle[inspection.status]}>{statusLabel(inspection.status)}</Badge>
                      {inspection.durationSec ? (
                        <p className="mt-1 text-[10px] text-faint">{formatDuration(inspection.durationSec)}</p>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-end align-top">
                      <p className={cn('num text-sm font-semibold', complianceColor(inspection.compliancePct))}>
                        {running ? `${formatPct(inspection.progress)}` : formatPct(inspection.compliancePct)}
                      </p>
                      {inspection.score !== null && inspection.maxScore !== null ? (
                        <p className="num text-[10px] text-faint">
                          {t('inspections.pts', { score: inspection.score, max: inspection.maxScore })}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-end align-top">
                      <div className="flex items-center justify-end gap-1">
                        {canCreate ? (
                          <Button size="sm" variant="ghost" onClick={() => duplicate.mutate(inspection.id)}>
                            {t('inspections.repeat')}
                          </Button>
                        ) : null}
                        {inspection.status === 'submitted' && canManage ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            loading={closeInspection.isPending}
                            onClick={() => closeInspection.mutate(inspection.id)}
                          >
                            {t('inspections.close')}
                          </Button>
                        ) : null}
                        <a href={withTenantQuery(`/api/inspections/${inspection.id}/export.csv`)} download>
                          <Button size="sm" variant="ghost">
                            {t('inspections.csv')}
                          </Button>
                        </a>
                        <Link to={running ? `/inspections/${inspection.id}/run` : `/inspections/${inspection.id}`}>
                          <Button size="sm" variant={running ? 'primary' : 'secondary'}>
                            {t(running ? 'inspections.continue' : 'inspections.report')}
                          </Button>
                        </Link>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          {/* Mobile cards */}
          <ul className="divide-y divide-edge lg:hidden">
            {inspections.map((inspection) => {
              const running = inspection.status === 'in_progress' || inspection.status === 'draft'
              return (
                <li key={inspection.id} className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <Link
                      to={running ? `/inspections/${inspection.id}/run` : `/inspections/${inspection.id}`}
                      className="min-w-0 flex-1"
                    >
                      <p className="truncate text-sm text-ink">{inspection.title}</p>
                      <p className="mt-0.5 truncate text-[11px] text-faint">
                        {inspection.code} · {inspection.siteName}
                      </p>
                    </Link>
                    <div className="shrink-0 text-end">
                      <p className={cn('num text-sm font-semibold', complianceColor(inspection.compliancePct))}>
                        {running ? formatPct(inspection.progress) : formatPct(inspection.compliancePct)}
                      </p>
                      <Badge className={cn('mt-1', statusStyle[inspection.status])}>
                        {statusLabel(inspection.status)}
                      </Badge>
                    </div>
                  </div>

                  {running ? <Progress value={inspection.progress} className="mt-3" /> : null}

                  <div className="mt-3 flex items-center gap-2">
                    <Link to={running ? `/inspections/${inspection.id}/run` : `/inspections/${inspection.id}`}>
                      <Button size="sm" variant={running ? 'primary' : 'secondary'} block className="flex-1">
                        {t(running ? 'inspections.continue' : 'inspections.openReport')}
                      </Button>
                    </Link>
                    {canCreate ? (
                      <Button size="sm" variant="ghost" onClick={() => duplicate.mutate(inspection.id)}>
                        {t('inspections.repeat')}
                      </Button>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
        </Card>
      )}

      {/* Pagination */}
      {data && data.totalPages > 1 ? (
        <div className="mt-4 flex items-center justify-between text-xs">
          <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setFilter('page', String(page - 1))}>
            {t('inspections.previous')}
          </Button>
          <span className="num text-muted">{t('inspections.pageOf', { page: data.page, total: data.totalPages })}</span>
          <Button
            size="sm"
            variant="ghost"
            disabled={page >= data.totalPages}
            onClick={() => setFilter('page', String(page + 1))}
          >
            {t('inspections.next')}
          </Button>
        </div>
      ) : null}

      <NewInspectionModal
        open={newOpen}
        onClose={() => {
          setNewOpen(false)
          const next = new URLSearchParams(params)
          next.delete('new')
          setParams(next, { replace: true })
        }}
        sites={sites?.sites ?? []}
        templates={templates?.templates ?? []}
        onCreated={(inspection) => navigate(`/inspections/${inspection.id}/run`)}
      />
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Start an inspection
 * ------------------------------------------------------------------ */

function NewInspectionModal({
  open,
  onClose,
  sites,
  templates,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  sites: Site[]
  templates: TemplateSummary[]
  onCreated: (inspection: Inspection) => void
}) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const { user, hasPermission } = useSession()
  const canAssign = hasPermission('inspection:manage')
  const { t } = useI18n()

  const [siteId, setSiteId] = useState('')
  const [templateId, setTemplateId] = useState('')
  const [assigneeId, setAssigneeId] = useState('')
  const [title, setTitle] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})

  const { data: users } = useQuery({
    queryKey: queryKeys.users(),
    queryFn: () => api.get<{ users: User[] }>('/api/users'),
    enabled: canAssign,
  })

  useEffect(() => {
    if (!open) return
    setSiteId(sites[0]?.id ?? '')
    setTemplateId(templates[0]?.id ?? '')
    setAssigneeId('')
    setTitle('')
    setErrors({})
  }, [open, sites, templates])

  const create = useMutation({
    mutationFn: () =>
      api.post<{ inspection: Inspection }>('/api/inspections', {
        siteId,
        templateId,
        title: title.trim() || undefined,
        assigneeId: assigneeId || null,
        clientId: `web-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        startNow: true,
      }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.inspections() })
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      toast.push(t('inspections.started'), 'success')
      onCreated(result.inspection)
      onClose()
    },
    onError: (error) => {
      if (error instanceof ApiError) setErrors(error.fieldErrors())
      toast.push(error instanceof Error ? error.message : t('inspections.start.error'), 'error')
    },
  })

  const selectedTemplate = templates.find((template) => template.id === templateId)

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('inspections.start.title')}
      description={t('inspections.start.description')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            loading={create.isPending}
            disabled={!siteId || !templateId}
            onClick={() => create.mutate()}
          >
            {t('inspections.start.submit')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t('inspections.start.template')} required error={errors.templateId}>
          <Select value={templateId} onChange={(event) => setTemplateId(event.target.value)}>
            {templates.length === 0 ? <option value="">{t('inspections.start.noTemplates')}</option> : null}
            {templates.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name} · {t('inspections.start.items', { count: template.itemCount })}
              </option>
            ))}
          </Select>
        </Field>

        {selectedTemplate ? (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-edge bg-raised px-3 py-2 text-[11px] text-muted">
            <span className="num">{t('inspections.start.questions', { count: selectedTemplate.itemCount })}</span>
            {selectedTemplate.criticalCount > 0 ? (
              <span className="text-rose-300">{t('inspections.start.criticalCount', { count: selectedTemplate.criticalCount })}</span>
            ) : null}
            <span>{t('inspections.start.used', { count: selectedTemplate.timesUsed })}</span>
            {selectedTemplate.description ? (
              <span className="w-full truncate text-faint">{selectedTemplate.description}</span>
            ) : null}
          </div>
        ) : null}

        <Field label={t('inspections.start.site')} required error={errors.siteId}>
          <Select value={siteId} onChange={(event) => setSiteId(event.target.value)}>
            {sites.length === 0 ? <option value="">{t('inspections.start.noSites')}</option> : null}
            {sites.map((site) => (
              <option key={site.id} value={site.id}>
                {site.name} ({site.code})
              </option>
            ))}
          </Select>
        </Field>

        {canAssign ? (
          <Field label={t('inspections.start.assignee')} hint={t('inspections.start.assigneeHint')}>
            <Select value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)}>
              <option value="">{t('inspections.start.nobody')}</option>
              {users?.users
                .filter((candidate) => candidate.isActive)
                .map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.name} — {roleLabel(candidate.role)}
                  </option>
                ))}
            </Select>
          </Field>
        ) : null}

        <Field label={t('inspections.start.title2')} hint={t('inspections.start.titleHint')} error={errors.title}>
          <Textarea rows={2} value={title} onChange={(event) => setTitle(event.target.value)} />
        </Field>

        <p className="text-[11px] text-faint">{t('inspections.start.youAreInspector', { name: user?.name ?? '' })}</p>
      </div>
    </Modal>
  )
}
