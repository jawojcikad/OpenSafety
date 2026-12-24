import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, api, qs } from '../lib/api'
import { queryKeys } from '../lib/query'
import { useSession } from '../lib/session'
import { translate, useI18n } from '../lib/i18n'
import {
  issueStatusLabel,
  ISSUE_STATUS_STYLE,
  severityLabel,
  SEVERITY_ORDER,
  SEVERITY_STYLE,
  dueLabel,
  formatDate,
  formatDateTime,
  formatRelative,
  toDateInput,
  toIso,
} from '../lib/format'
import { PhotoGallery, PhotoUploader } from '../components/photos'
import { QrLabel } from '../components/qr'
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
  Select,
  Skeleton,
  Stat,
  Tabs,
  Textarea,
  Toggle,
  cn,
  useToast,
} from '../components/ui'
import type { Comment, Issue, IssueStatus, Severity, Site, User } from '../lib/types'

/* ------------------------------------------------------------------ *
 * Server payloads
 * ------------------------------------------------------------------ */

interface IssueListResponse {
  issues: Issue[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

interface IssueSummaryResponse {
  bySeverity: { severity: Severity; total: number }[]
  byStatus: { status: IssueStatus; total: number }[]
}

interface InspectionRef {
  id: string
  code: string
  title: string
}

interface IssueDetailResponse {
  issue: Issue
  comments: Comment[]
  inspection: InspectionRef | null
}

interface IssueResponse {
  issue: Issue
}

interface UsersResponse {
  users: User[]
}

interface SitesResponse {
  sites: Site[]
}

interface QrResponse {
  url: string
  issue: { id: string; code: string; title: string; site: string }
}

/** Everything the PATCH endpoint accepts for an existing action. */
interface IssuePatch {
  title?: string
  description?: string | null
  severity?: Severity
  status?: IssueStatus
  assigneeId?: string | null
  dueDate?: string | null
  rootCause?: string | null
  immediateAction?: string | null
  resolutionNote?: string | null
  photoIds?: string[]
}

/* ------------------------------------------------------------------ *
 * Page
 * ------------------------------------------------------------------ */

const PAGE_SIZE = 25

type StatusTab = 'all' | 'open_group' | 'in_progress' | 'blocked' | 'resolved' | 'closed'

export default function IssuesPage() {
  const { id } = useParams<{ id: string | undefined }>()
  const issueId = id ?? ''
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { user, canVerify, hasPermission } = useSession()
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const toast = useToast()

  const userId = user?.id ?? ''
  const canCreate = hasPermission('issue:create')
  const canManageIssues = hasPermission('issue:manage')
  const canAssign = canManageIssues

  /* --- the URL is the single source of truth for filters --- */

  const status = normaliseStatus(searchParams.get('status'))
  const severity = normaliseSeverity(searchParams.get('severity'))
  const overdue = searchParams.get('overdue') === '1'
  const mine = searchParams.get('assignee') === 'me'
  const query = searchParams.get('q') ?? ''
  const page = Math.max(1, Number.parseInt(searchParams.get('page') ?? '1', 10) || 1)

  const updateParams = useCallback(
    (patch: Record<string, string | null>, keepPage = false) => {
      const next = new URLSearchParams(searchParams)
      for (const [key, value] of Object.entries(patch)) {
        if (value === null || value === '') next.delete(key)
        else next.set(key, value)
      }
      if (!keepPage) next.delete('page')
      setSearchParams(next, { replace: true })
    },
    [searchParams, setSearchParams],
  )

  const clearFilters = useCallback(() => {
    setSearchParams(new URLSearchParams(), { replace: true })
  }, [setSearchParams])

  const hasFilters = status !== 'all' || severity !== '' || overdue || mine || query !== ''

  /* --- debounced search box --- */

  const [searchDraft, setSearchDraft] = useState(query)
  useEffect(() => {
    setSearchDraft(query)
  }, [query])
  useEffect(() => {
    if (searchDraft === query) return
    const timer = window.setTimeout(() => updateParams({ q: searchDraft.trim() || null }), 300)
    return () => window.clearTimeout(timer)
  }, [searchDraft, query, updateParams])

  /* --- queries --- */

  const listParams = useMemo(
    () => ({
      status: status === 'all' ? null : status,
      severity: severity === '' ? null : severity,
      overdue: overdue ? '1' : null,
      assigneeId: mine && userId ? userId : null,
      q: query === '' ? null : query,
      page,
      pageSize: PAGE_SIZE,
    }),
    [status, severity, overdue, mine, userId, query, page],
  )

  const list = useQuery({
    queryKey: queryKeys.issues(listParams),
    queryFn: () => api.get<IssueListResponse>(`/api/issues${qs(listParams)}`),
    // Keeps the previous rows on screen while a new filter is fetched.
    placeholderData: (previous) => previous,
  })

  const summary = useQuery({
    queryKey: queryKeys.issues({ summary: true }),
    queryFn: () => api.get<IssueSummaryResponse>('/api/issues/summary'),
  })

  const overdueCount = useQuery({
    queryKey: queryKeys.issues({ overdue: 1, pageSize: 1 }),
    queryFn: () => api.get<IssueListResponse>(`/api/issues${qs({ overdue: 1, pageSize: 1 })}`),
  })

  const detail = useQuery({
    queryKey: queryKeys.issue(issueId),
    queryFn: () => api.get<IssueDetailResponse>(`/api/issues/${issueId}`),
    enabled: issueId !== '',
  })

  const sites = useQuery({
    queryKey: queryKeys.sites(),
    queryFn: () => api.get<SitesResponse>('/api/sites'),
    staleTime: 5 * 60_000,
  })

  const users = useQuery({
    queryKey: queryKeys.users(),
    queryFn: () => api.get<UsersResponse>('/api/users'),
    enabled: canAssign,
    staleTime: 5 * 60_000,
  })

  /* --- header totals --- */

  const statusTotals = useMemo(() => {
    const map = new Map<IssueStatus, number>(
      (summary.data?.byStatus ?? []).map((row) => [row.status, row.total]),
    )
    const openGroup =
      (map.get('open') ?? 0) + (map.get('in_progress') ?? 0) + (map.get('blocked') ?? 0)
    const all = [...map.values()].reduce((total, value) => total + value, 0)
    return { map, openGroup, all }
  }, [summary.data])

  const criticalOpen =
    (summary.data?.bySeverity ?? []).find((row) => row.severity === 'critical')?.total ?? 0
  const overdueTotal = overdueCount.data?.total ?? 0

  const tabs = useMemo(() => {
    const countFor = (tab: StatusTab): number => {
      if (tab === 'all') return statusTotals.all
      if (tab === 'open_group') return statusTotals.openGroup
      return statusTotals.map.get(tab) ?? 0
    }
    return STATUS_TABS.map((tab) => ({ id: tab.id, label: t(tab.labelKey), count: countFor(tab.id) }))
  }, [statusTotals, t])

  /* --- keep the page inside the result set --- */

  useEffect(() => {
    if (list.data && page > list.data.totalPages) updateParams({ page: null })
  }, [list.data, page, updateParams])

  /* --- mutations --- */

  const [busy, setBusy] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [resolveOpen, setResolveOpen] = useState(false)
  const [blockOpen, setBlockOpen] = useState(false)
  const [note, setNote] = useState('')
  const [noteError, setNoteError] = useState<string | null>(null)
  const [qr, setQr] = useState<QrResponse | null>(null)
  const [qrLoading, setQrLoading] = useState(false)

  const refresh = useCallback(async () => {
    // `['issues']` is a prefix key: it covers the list, the summary, the
    // overdue counter and the open detail in one sweep.
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['issues'] }),
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
    ])
  }, [queryClient])

  const runPatch = useCallback(
    async (patch: IssuePatch): Promise<string | null> => {
      if (issueId === '') return t('issues.noActionSelected')
      try {
        const { issue } = await api.patch<IssueResponse>(`/api/issues/${issueId}`, patch)
        // Patch the cached detail immediately so the panel never shows a
        // stale status badge while the refetch is in flight.
        queryClient.setQueryData<IssueDetailResponse>(queryKeys.issue(issueId), (current) =>
          current ? { ...current, issue } : current,
        )
        await refresh()
        return null
      } catch (error) {
        return messageOf(error)
      }
    },
    [issueId, queryClient, refresh, t],
  )

  const patchAndToast = useCallback(
    async (key: string, patch: IssuePatch, message: string) => {
      setBusy(key)
      const error = await runPatch(patch)
      setBusy(null)
      if (error) toast.push(error, 'error')
      else toast.push(message, 'success')
    },
    [runPatch, toast],
  )

  const submitNote = useCallback(
    async (status: IssueStatus) => {
      const text = note.trim()
      if (text === '') {
        setNoteError(t(status === 'resolved' ? 'issues.resolveNoteRequired' : 'issues.blockNoteRequired'))
        return
      }
      setNoteError(null)
      setBusy(status === 'resolved' ? 'resolve' : 'block')
      const error = await runPatch({ status, resolutionNote: text })
      setBusy(null)
      if (error) {
        // Server-side validation (400) is surfaced inline, right where it is fixed.
        setNoteError(error)
        return
      }
      setNote('')
      setResolveOpen(false)
      setBlockOpen(false)
      toast.push(t(status === 'resolved' ? 'issues.resolved' : 'issues.blocked'), 'success')
    },
    [note, runPatch, toast, t],
  )

  const verify = useCallback(async () => {
    if (issueId === '') return
    setBusy('verify')
    try {
      await api.post<IssueResponse>(`/api/issues/${issueId}/verify`)
      await refresh()
      toast.push(t('issues.verified'), 'success')
    } catch (error) {
      toast.push(messageOf(error), 'error')
    } finally {
      setBusy(null)
    }
  }, [issueId, refresh, toast, t])

  const submitComment = useCallback(
    async (body: string): Promise<boolean> => {
      if (issueId === '') return false
      try {
        await api.post(`/api/issues/${issueId}/comments`, { body })
        await refresh()
        return true
      } catch (error) {
        toast.push(messageOf(error), 'error')
        return false
      }
    },
    [issueId, refresh, toast],
  )

  const openQr = useCallback(async () => {
    if (issueId === '') return
    setQrLoading(true)
    try {
      setQr(await api.get<QrResponse>(`/api/issues/${issueId}/qr`))
    } catch (error) {
      toast.push(messageOf(error), 'error')
    } finally {
      setQrLoading(false)
    }
  }, [issueId, toast])

  /* --- navigation --- */

  const closeDetail = useCallback(() => {
    navigate({ pathname: '/issues', search: location.search })
  }, [navigate, location.search])

  const handleCreated = useCallback(
    (issue: Issue) => {
      setCreateOpen(false)
      void refresh()
      toast.push(t('issues.created', { code: issue.code }), 'success')
      navigate({ pathname: `/issues/${issue.id}`, search: location.search })
    },
    [location.search, navigate, refresh, toast, t],
  )

  /* --- permissions --- */

  const issue = detail.data?.issue
  const canEdit = Boolean(
    user && issue && canCreate && (canManageIssues || issue.createdBy === user.id || issue.assigneeId === user.id),
  )
  const canChangeSeverity = Boolean(user && issue && canCreate && (canManageIssues || issue.createdBy === user.id))

  const activeSites = useMemo(
    () => (sites.data?.sites ?? []).filter((site) => site.isActive).sort((a, b) => a.name.localeCompare(b.name)),
    [sites.data],
  )
  const assignableUsers = useMemo(
    () => (users.data?.users ?? []).filter((person) => person.isActive).sort((a, b) => a.name.localeCompare(b.name)),
    [users.data],
  )

  const total = list.data?.total ?? 0
  // A stale ?page= beyond the result set must not read as "no results".
  const outOfRange = Boolean(list.data && page > list.data.totalPages)

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('issues.title')}
        subtitle={
          <span className="text-muted">
            {summary.isPending
              ? t('issues.subtitle.loading')
              : hasFilters
                ? t('issues.subtitle.filtered', { total, open: statusTotals.openGroup })
                : t('issues.subtitle.default', { total })}
          </span>
        }
        action={
          canCreate ? (
            <Button variant="primary" onClick={() => setCreateOpen(true)}>
              {t('issues.new')}
            </Button>
          ) : null
        }
      />

      {summary.isPending ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, index) => (
            <Skeleton key={index} className="h-24" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <Stat
            label={t('issues.stat.openActions')}
            value={statusTotals.openGroup}
            hint={overdueTotal > 0 ? t('issues.stat.openActionsHint', { count: overdueTotal }) : t('issues.stat.nothingOverdue')}
            tone={overdueTotal > 0 ? 'fail' : 'default'}
          />
          <Stat
            label={t('issues.stat.overdue')}
            value={overdueTotal}
            hint={t(overdueCount.isPending ? 'issues.stat.counting' : 'issues.stat.stillOpen')}
            tone={overdueTotal > 0 ? 'fail' : 'pass'}
          />
          <div className="col-span-2 sm:col-span-1">
            <Stat
              label={t('issues.stat.criticalOpen')}
              value={criticalOpen}
              hint={t(criticalOpen > 0 ? 'issues.stat.needsAttention' : 'issues.stat.allClear')}
              tone={criticalOpen > 0 ? 'fail' : 'pass'}
            />
          </div>
        </div>
      )}

      {/* Filters */}
      <Card className="space-y-3 p-4">
        <Tabs tabs={tabs} value={status} onChange={(next) => updateParams({ status: next === 'all' ? null : next })} />

        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
          <Field label={t('issues.searchLabel')} hint={t('issues.searchHint')}>
            <Input
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
              inputMode="search"
              autoComplete="off"
            />
          </Field>
          <Field label={t('issues.severity')}>
            <Picker
              value={severity}
              onChange={(value) => updateParams({ severity: value || null })}
              options={[
                { value: '', label: t('issues.allSeverities') },
                ...SEVERITY_ORDER.map((level) => ({ value: level, label: severityLabel(level) })),
              ]}
            />
          </Field>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <Toggle
            checked={overdue}
            onChange={(value) => updateParams({ overdue: value ? '1' : null })}
            label={t('issues.overdueOnly')}
            description={t('issues.overdueOnlyDesc')}
          />
          <Toggle
            checked={mine}
            onChange={(value) => updateParams({ assignee: value ? 'me' : null })}
            label={t('issues.mineOnly')}
            description={
              user
                ? t('issues.mineOnlyDescUser', { name: user.name.split(' ')[0] ?? '' })
                : t('issues.mineOnlyDesc')
            }
          />
        </div>
      </Card>

      {/* List + detail */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(360px,440px)] xl:items-start">
        <Card className="min-w-0 overflow-hidden">
          <CardHeader
            title={t('issues.cardTitle')}
            subtitle={
              list.isPending || outOfRange
                ? t('issues.cardLoading')
                : hasFilters
                  ? t('issues.cardMatch', { count: total })
                  : t('issues.subtitle.total', { count: total })
            }
            action={
              hasFilters ? (
                <Button size="sm" variant="ghost" onClick={clearFilters}>
                  {t('common.clearFilters')}
                </Button>
              ) : null
            }
          />

          {list.isPending || outOfRange ? (
            <ul className="divide-y divide-edge">
              {Array.from({ length: 6 }).map((_, index) => (
                <li key={index} className="space-y-2 px-4 py-3.5">
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-4 w-20" />
                    <Skeleton className="h-4 w-16 rounded-full" />
                  </div>
                  <Skeleton className="h-4 w-4/5" />
                  <Skeleton className="h-3 w-2/3" />
                </li>
              ))}
            </ul>
          ) : list.data && list.data.issues.length > 0 ? (
            <>
              <ul className={cn('divide-y divide-edge transition-opacity', list.isFetching && 'opacity-60')}>
                {list.data.issues.map((row) => (
                  <li key={row.id}>
                    <Link
                      to={`/issues/${row.id}${location.search}`}
                      className={cn(
                        'block px-4 py-3.5 transition-colors hover:bg-raised/50',
                        row.id === issueId && 'bg-raised',
                      )}
                    >
                      <div className="flex items-start gap-3">
                        <span
                          className={cn('mt-1 h-9 w-1 shrink-0 rounded-full', SEVERITY_BAR[row.severity])}
                          aria-hidden
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="num font-mono text-[11px] text-faint">{row.code}</span>
                            <Badge className={SEVERITY_STYLE[row.severity]}>
                              {severityLabel(row.severity)}
                            </Badge>
                            {row.isOverdue ? (
                              <Badge className="border-rose-500/30 bg-rose-500/15 text-rose-300">
                                {t('issues.overdueBadge')}
                              </Badge>
                            ) : null}
                          </div>
                          <p className="mt-1 line-clamp-2 text-sm font-medium text-ink">{row.title}</p>
                          <p className="mt-1 truncate text-[11px] text-faint">
                            {row.siteName} · {t('format.openDays', { count: row.daysOpen })} ·{' '}
                            <span className={row.isOverdue ? 'font-medium text-rose-300' : undefined}>
                              {dueLabel(row.dueDate, row.isOverdue)}
                            </span>
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <Badge className={ISSUE_STATUS_STYLE[row.status]}>
                              {issueStatusLabel(row.status)}
                            </Badge>
                            {row.inspectionCode ? (
                              <span className="num rounded-full border border-edge bg-raised px-2 py-0.5 font-mono text-[10px] text-muted">
                                {row.inspectionCode}
                              </span>
                            ) : null}
                            {row.commentCount > 0 ? (
                              <span className="num flex items-center gap-1 text-[10px] text-faint">
                                <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="size-3">
                                  <path d="M17 10a6 6 0 0 1-6 6H6l-3 2V9a6 6 0 0 1 6-6h2a6 6 0 0 1 6 7Z" strokeLinejoin="round" />
                                </svg>
                                {row.commentCount}
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          {row.assigneeName ? (
                            <Avatar name={row.assigneeName} size="sm" />
                          ) : (
                            <span className="text-[10px] text-faint">{t('common.unassigned')}</span>
                          )}
                        </div>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>

              {list.data.totalPages > 1 ? (
                <div className="flex items-center justify-between gap-3 border-t border-edge px-4 py-3">
                  <span className="num text-xs text-muted">
                    {t('issues.pageOfTotal', { page, total: list.data.totalPages, count: total })}
                  </span>
                  <div className="flex shrink-0 gap-2">
                    <Button
                      size="md"
                      disabled={page <= 1}
                      onClick={() => updateParams({ page: String(page - 1) }, true)}
                    >
                      {t('issues.previous')}
                    </Button>
                    <Button
                      size="md"
                      disabled={page >= list.data.totalPages}
                      onClick={() => updateParams({ page: String(page + 1) }, true)}
                    >
                      {t('issues.next')}
                    </Button>
                  </div>
                </div>
              ) : null}
            </>
          ) : list.error ? (
            <EmptyState
              title={t('issues.loadError')}
              description={messageOf(list.error)}
              action={
                <Button size="sm" onClick={() => void list.refetch()}>
                  {t('common.tryAgain')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={<WarningIcon />}
              title={t(hasFilters ? 'issues.empty.filtered' : 'issues.empty.none')}
              description={t(hasFilters ? 'issues.empty.filteredBody' : 'issues.empty.noneBody')}
              action={
                hasFilters ? (
                  <Button size="sm" onClick={clearFilters}>
                    {t('common.clearFilters')}
                  </Button>
                ) : canCreate ? (
                  <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
                    {t('issues.new')}
                  </Button>
                ) : null
              }
            />
          )}
        </Card>

        {issueId ? (
          <div
            className={cn(
              'fixed inset-0 z-50 flex flex-col bg-canvas',
              'xl:static xl:z-auto xl:max-h-[calc(100dvh-2rem)] xl:self-start xl:overflow-hidden',
              'xl:rounded-xl xl:border xl:border-edge xl:bg-surface',
            )}
          >
            <IssueDetail
              data={detail.data}
              error={detail.error}
              onRetry={() => void detail.refetch()}
              onClose={closeDetail}
              users={assignableUsers}
              canEdit={canEdit}
              canAssign={canAssign}
              canChangeSeverity={canChangeSeverity}
              canVerify={canVerify}
              busy={busy}
              onPatch={(key, patch, message) => void patchAndToast(key, patch, message)}
              onOpenResolve={() => {
                setNote('')
                setNoteError(null)
                setResolveOpen(true)
              }}
              onOpenBlock={() => {
                setNote('')
                setNoteError(null)
                setBlockOpen(true)
              }}
              onVerify={() => void verify()}
              onComment={(body) => submitComment(body)}
              onOpenQr={() => void openQr()}
              qrLoading={qrLoading}
            />
          </div>
        ) : (
          <Card className="hidden xl:block">
            <EmptyState
              icon={<ListIcon />}
              title={t('issues.selectAction')}
              description={t('issues.selectActionBody')}
            />
          </Card>
        )}
      </div>

      <CreateIssueModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        sites={activeSites}
        users={assignableUsers}
        canAssign={canAssign}
        onCreated={handleCreated}
      />

      {issue ? (
        <>
          <Modal
            open={resolveOpen}
            onClose={() => setResolveOpen(false)}
            title={t('issues.resolve.title', { code: issue.code })}
            description={t('issues.resolve.description')}
            footer={
              <>
                <Button variant="ghost" onClick={() => setResolveOpen(false)}>
                  {t('common.cancel')}
                </Button>
                <Button
                  variant="success"
                  loading={busy === 'resolve'}
                  onClick={() => void submitNote('resolved')}
                >
                  {t('issues.resolve.mark')}
                </Button>
              </>
            }
          >
            <Field
              label={t('issues.detail.resolutionNote')}
              required
              error={noteError ?? undefined}
              hint={t('issues.resolve.hint')}
            >
              <Textarea
                rows={5}
                maxLength={4000}
                value={note}
                onChange={(event) => {
                  setNote(event.target.value)
                  if (noteError) setNoteError(null)
                }}
              />
            </Field>
            {issue.resolutionNote ? (
              <p className="mt-3 rounded-xl border border-edge bg-raised px-3 py-2 text-xs whitespace-pre-wrap text-muted">
                {t('issues.resolve.onFile', { note: issue.resolutionNote })}
              </p>
            ) : null}
          </Modal>

          <Modal
            open={blockOpen}
            onClose={() => setBlockOpen(false)}
            title={t('issues.block.title', { code: issue.code })}
            description={t('issues.block.description')}
            footer={
              <>
                <Button variant="ghost" onClick={() => setBlockOpen(false)}>
                  {t('common.cancel')}
                </Button>
                <Button
                  variant="primary"
                  loading={busy === 'block'}
                  onClick={() => void submitNote('blocked')}
                >
                  {t('issues.block.mark')}
                </Button>
              </>
            }
          >
            <Field
              label={t('issues.create.whatIsWrong')}
              required
              error={noteError ?? undefined}
              hint={t('issues.block.hint')}
            >
              <Textarea
                rows={4}
                maxLength={4000}
                value={note}
                onChange={(event) => {
                  setNote(event.target.value)
                  if (noteError) setNoteError(null)
                }}
              />
            </Field>
          </Modal>
        </>
      ) : null}

      {qr ? (
        <QrLabel
          value={qr.url}
          title={qr.issue.code}
          subtitle={`${qr.issue.title} · ${qr.issue.site}`}
          onClose={() => setQr(null)}
        />
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Detail panel
 * ------------------------------------------------------------------ */

interface DetailProps {
  data: IssueDetailResponse | undefined
  error: Error | null
  onRetry: () => void
  onClose: () => void
  users: User[]
  canEdit: boolean
  canAssign: boolean
  canChangeSeverity: boolean
  canVerify: boolean
  busy: string | null
  onPatch: (key: string, patch: IssuePatch, message: string) => void
  onOpenResolve: () => void
  onOpenBlock: () => void
  onVerify: () => void
  onComment: (body: string) => Promise<boolean>
  onOpenQr: () => void
  qrLoading: boolean
}

function IssueDetail({
  data,
  error,
  onRetry,
  onClose,
  users,
  canEdit,
  canAssign,
  canChangeSeverity,
  canVerify,
  busy,
  onPatch,
  onOpenResolve,
  onOpenBlock,
  onVerify,
  onComment,
  onOpenQr,
  qrLoading,
}: DetailProps) {
  const { t } = useI18n()
  const [dueDraft, setDueDraft] = useState('')
  const issue = data?.issue
  const dueValue = issue ? toDateInput(issue.dueDate) : ''

  // Re-seed the date input when the server value changes or a different
  // action is opened, without wiping an unsaved edit on every refetch.
  useEffect(() => {
    setDueDraft(dueValue)
  }, [issue?.id, dueValue])

  // Data wins over error: a failed background refetch must not blank a panel
  // that is already showing a valid action.
  if (!data || !issue) {
    if (error) {
      const missing = error instanceof ApiError && error.status === 404
      return (
        <div className="flex min-h-0 flex-1 flex-col">
          <DetailTopBar code={null} onClose={onClose} />
          <div className="flex-1 overflow-y-auto">
            <EmptyState
              title={t(missing ? 'issues.notFound' : 'issues.loadOneError')}
              description={messageOf(error)}
              action={
                <Button size="sm" onClick={onRetry}>
                  {t('common.tryAgain')}
                </Button>
              }
            />
          </div>
        </div>
      )
    }
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-edge px-4 py-3">
          <BackButton onClick={onClose} />
          <Skeleton className="h-5 w-28" />
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          <Skeleton className="h-5 w-3/4" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      </div>
    )
  }

  const locked = issue.status === 'closed' || issue.status === 'not_required'
  const dueChanged = dueDraft !== toDateInput(issue.dueDate)
  const verifier = users.find((person) => person.id === issue.verifiedBy)?.name

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DetailTopBar code={issue.code} onClose={onClose} onOpenQr={onOpenQr} qrLoading={qrLoading} />

      <div className="flex-1 overflow-y-auto">
        <div className="border-b border-edge px-4 py-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge className={SEVERITY_STYLE[issue.severity]}>{severityLabel(issue.severity)}</Badge>
            <Badge className={ISSUE_STATUS_STYLE[issue.status]} dot>
              {issueStatusLabel(issue.status)}
            </Badge>
            {issue.isOverdue ? (
              <Badge className="border-rose-500/30 bg-rose-500/15 text-rose-300">{t('issues.overdueBadge')}</Badge>
            ) : null}
          </div>
          <h2 className="mt-2 text-base leading-snug font-semibold break-words text-ink">{issue.title}</h2>
          {issue.prompt ? (
            <p className="mt-1 text-xs break-words text-faint">
              {t('issues.detail.fromCheck', { prompt: issue.prompt })}
              {issue.category ? ` · ${issue.category}` : ''}
            </p>
          ) : null}
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-b border-edge px-4 py-4">
          <MetaCell label={t('issues.detail.meta.site')} value={issue.siteName ?? '—'} />
          <MetaCell label={t('issues.detail.meta.assignee')} value={issue.assigneeName ?? t('common.unassigned')} />
          <MetaCell label={t('issues.detail.meta.raisedBy')} value={issue.createdByName ?? '—'} />
          <MetaCell
            label={t('issues.detail.meta.raised')}
            value={formatRelative(issue.createdAt)}
            title={formatDateTime(issue.createdAt)}
          />
          <MetaCell
            label={t('issues.detail.meta.due')}
            value={dueLabel(issue.dueDate, issue.isOverdue)}
            tone={issue.isOverdue ? 'fail' : 'default'}
          />
          <MetaCell label={t('issues.detail.meta.daysOpen')} value={t('format.daysShort', { count: issue.daysOpen })} />
          <div className="col-span-2 min-w-0">
            <dt className="text-[10px] font-medium tracking-wider text-faint uppercase">
              {t('issues.detail.meta.linkedInspection')}
            </dt>
            <dd className="mt-0.5 min-w-0 text-xs text-ink">
              {data.inspection ? (
                <Link
                  to={`/inspections/${data.inspection.id}`}
                  className="flex min-w-0 items-center gap-1.5 text-brand hover:underline"
                >
                  <span className="num shrink-0 font-mono">{data.inspection.code}</span>
                  <span className="truncate">{data.inspection.title}</span>
                </Link>
              ) : issue.inspectionCode ? (
                <span className="num font-mono">{issue.inspectionCode}</span>
              ) : (
                <span className="text-faint">{t('issues.detail.meta.raisedManually')}</span>
              )}
            </dd>
          </div>
          {issue.resolvedAt || issue.closedAt ? (
            <div className="col-span-2">
              <dt className="text-[10px] font-medium tracking-wider text-faint uppercase">
                {t('issues.detail.meta.closure')}
              </dt>
              <dd className="mt-0.5 text-xs text-ink">
                {issue.resolvedAt ? t('issues.detail.closure.resolved', { date: formatDate(issue.resolvedAt) }) : null}
                {issue.closedAt
                  ? `${issue.resolvedAt ? ' · ' : ''}${t('issues.detail.closure.closed', { date: formatDate(issue.closedAt) })}`
                  : null}
                {issue.verifiedAt
                  ? ` · ${t('issues.detail.closure.verified', { date: formatDate(issue.verifiedAt) })}`
                  : ''}
                {verifier ? t('issues.detail.closure.by', { name: verifier }) : ''}
              </dd>
            </div>
          ) : null}
        </dl>

        {/* Workflow */}
        <div className="flex flex-wrap items-center gap-2 border-b border-edge px-4 py-3">
          {canEdit ? (
            <>
              {issue.status === 'not_required' ? (
                <p className="text-xs text-muted">{t('issues.detail.notRequired')}</p>
              ) : null}
              {issue.status === 'open' ? (
                <Button
                  variant="primary"
                  loading={busy === 'start'}
                  disabled={busy !== null && busy !== 'start'}
                  onClick={() => onPatch('start', { status: 'in_progress' }, t('issues.detail.movedToInProgress'))}
                >
                  {t('issues.detail.startWork')}
                </Button>
              ) : null}
              {issue.status === 'blocked' ? (
                <Button
                  variant="primary"
                  loading={busy === 'start'}
                  disabled={busy !== null && busy !== 'start'}
                  onClick={() => onPatch('start', { status: 'in_progress' }, t('issues.detail.workResumed'))}
                >
                  {t('issues.detail.resumeWork')}
                </Button>
              ) : null}
              {issue.status === 'open' || issue.status === 'in_progress' || issue.status === 'blocked' ? (
                <>
                  <Button
                    variant="secondary"
                    disabled={busy !== null}
                    onClick={onOpenBlock}
                  >
                    {t('issues.detail.block')}
                  </Button>
                  <Button variant="success" disabled={busy !== null} onClick={onOpenResolve}>
                    {t('issues.detail.resolve')}
                  </Button>
                </>
              ) : null}
              {issue.status === 'resolved' && canVerify ? (
                <Button
                  variant="success"
                  loading={busy === 'verify'}
                  disabled={busy !== null && busy !== 'verify'}
                  onClick={onVerify}
                >
                  {t('issues.detail.verifyClose')}
                </Button>
              ) : null}
              {issue.status === 'resolved' || issue.status === 'closed' ? (
                <Button
                  variant="secondary"
                  loading={busy === 'reopen'}
                  disabled={busy !== null && busy !== 'reopen'}
                  onClick={() => onPatch('reopen', { status: 'open' }, t('issues.detail.reopened'))}
                >
                  {t('issues.detail.reopen')}
                </Button>
              ) : null}
            </>
          ) : (
            <p className="text-xs text-muted">{t('issues.detail.followOnly')}</p>
          )}
        </div>

        {/* Body */}
        <section className="space-y-4 border-b border-edge px-4 py-4">
          <div>
            <h3 className="mb-1.5 text-xs font-medium tracking-wider text-muted uppercase">
              {t('issues.detail.description')}
            </h3>
            <p className="text-sm leading-relaxed whitespace-pre-wrap break-words text-ink">
              {issue.description || t('issues.detail.noDescription')}
            </p>
          </div>

          <div>
            <h3 className="mb-2 text-xs font-medium tracking-wider text-muted uppercase">
              {t('issues.detail.evidence')}
            </h3>
            {issue.photoIds.length > 0 ? <PhotoGallery photoIds={issue.photoIds} /> : null}
            {canEdit && !locked ? (
              <div className={issue.photoIds.length > 0 ? 'mt-2' : undefined}>
                <PhotoUploader
                  photoIds={[]}
                  onChange={(ids) => {
                    if (ids.length === 0) return
                    onPatch('photos', { photoIds: [...issue.photoIds, ...ids] }, t('issues.detail.photoAdded'))
                  }}
                  entity="issue"
                  max={Math.max(1, 12 - issue.photoIds.length)}
                  label={t('photos.addAPhoto')}
                />
              </div>
            ) : null}
            {issue.photoIds.length === 0 && (!canEdit || locked) ? (
              <p className="text-xs text-faint">{t('issues.detail.noPhotos')}</p>
            ) : null}
          </div>
        </section>

        {/* Editable fields */}
        <section className="space-y-4 border-b border-edge px-4 py-4">
          <h3 className="text-xs font-medium tracking-wider text-muted uppercase">{t('issues.detail.details')}</h3>

          {locked ? (
            <p className="rounded-xl border border-edge bg-raised px-3 py-2 text-xs text-muted">
              {t(issue.status === 'closed' ? 'issues.detail.closedLocked' : 'issues.detail.notRequiredLocked')}
            </p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label={t('issues.severity')}
              hint={canChangeSeverity ? undefined : t('issues.detail.severityHintLocked')}
            >
              <Picker
                value={issue.severity}
                onChange={(value) =>
                  onPatch('severity', { severity: value as Severity }, t('issues.detail.severityUpdated'))
                }
                options={SEVERITY_ORDER.map((level) => ({ value: level, label: severityLabel(level) }))}
                disabled={!canChangeSeverity || !canEdit || locked || busy !== null}
              />
            </Field>

            {canAssign ? (
              <Field label={t('issues.detail.meta.assignee')} hint={t('issues.detail.assigneeHint')}>
                <Picker
                  value={issue.assigneeId ?? ''}
                  onChange={(value) =>
                    onPatch('assignee', { assigneeId: value || null }, t('issues.detail.assignmentUpdated'))
                  }
                  options={[
                    { value: '', label: t('common.unassigned') },
                    ...users.map((person) => ({
                      value: person.id,
                      label: person.jobTitle ? `${person.name} — ${person.jobTitle}` : person.name,
                    })),
                  ]}
                  disabled={!canEdit || locked || busy !== null}
                />
              </Field>
            ) : null}

            <Field label={t('run.raise.dueDate')} hint={t('issues.detail.dueHint')}>
              <div className="flex gap-2">
                <Input
                  type="date"
                  value={dueDraft}
                  onChange={(event) => setDueDraft(event.target.value)}
                  disabled={!canEdit || locked || busy !== null}
                />
                <Button
                  size="md"
                  variant="secondary"
                  disabled={!dueChanged || !canEdit || locked || busy !== null}
                  loading={busy === 'dueDate'}
                  onClick={() =>
                    onPatch('dueDate', { dueDate: toIso(dueDraft) }, t('issues.detail.dueUpdated'))
                  }
                >
                  {t('common.save')}
                </Button>
              </div>
            </Field>
          </div>

          <EditableNote
            label={t('issues.detail.immediateAction')}
            hint={t('issues.detail.immediateHint')}
            value={issue.immediateAction}
            maxLength={2000}
            readOnly={!canEdit || locked}
            disabled={busy !== null}
            saving={busy === 'note:immediate'}
            onSave={(text) =>
              onPatch('note:immediate', { immediateAction: text || null }, t('issues.detail.immediateSaved'))
            }
          />

          <EditableNote
            label={t('issues.detail.rootCause')}
            hint={t('issues.detail.rootCauseHint')}
            value={issue.rootCause}
            maxLength={4000}
            readOnly={!canEdit || locked}
            disabled={busy !== null}
            saving={busy === 'note:rootCause'}
            onSave={(text) =>
              onPatch('note:rootCause', { rootCause: text || null }, t('issues.detail.rootCauseSaved'))
            }
          />

          <EditableNote
            label={t('issues.detail.resolutionNote')}
            hint={t('issues.detail.resolutionHint')}
            value={issue.resolutionNote}
            maxLength={4000}
            readOnly={!canEdit || locked}
            disabled={busy !== null}
            saving={busy === 'note:resolution'}
            onSave={(text) =>
              onPatch('note:resolution', { resolutionNote: text || null }, t('issues.detail.resolutionSaved'))
            }
          />
        </section>

        <CommentThread comments={data.comments} onSubmit={onComment} />
      </div>
    </div>
  )
}

function DetailTopBar({
  code,
  onClose,
  onOpenQr,
  qrLoading,
}: {
  code: string | null
  onClose: () => void
  onOpenQr?: () => void
  qrLoading?: boolean
}) {
  const { t } = useI18n()
  return (
    <div className="safe-top flex shrink-0 items-center gap-3 border-b border-edge px-3 py-2.5">
      <BackButton onClick={onClose} />
      {code ? <span className="num flex-1 font-mono text-xs text-muted">{code}</span> : <span className="flex-1" />}
      {onOpenQr ? (
        <Button size="sm" variant="ghost" onClick={onOpenQr} loading={qrLoading}>
          {t('issues.detail.qrLabel')}
        </Button>
      ) : null}
    </div>
  )
}

function BackButton({ onClick }: { onClick: () => void }) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={t('issues.detail.backAria')}
      className="-ms-1 flex items-center gap-1 rounded-lg px-2 py-1.5 text-muted transition-colors hover:bg-raised hover:text-ink"
    >
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-4">
        <path d="M12 4 6 10l6 6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="text-xs xl:hidden">{t('issues.detail.backLabel')}</span>
    </button>
  )
}

function MetaCell({
  label,
  value,
  tone = 'default',
  title,
}: {
  label: string
  value: string
  tone?: 'default' | 'fail'
  title?: string
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-medium tracking-wider text-faint uppercase">{label}</dt>
      <dd
        title={title}
        className={cn('mt-0.5 truncate text-xs', tone === 'fail' ? 'font-medium text-rose-300' : 'text-ink')}
      >
        {value}
      </dd>
    </div>
  )
}

function EditableNote({
  label,
  hint,
  value,
  maxLength,
  readOnly,
  disabled,
  saving,
  onSave,
}: {
  label: string
  hint: string
  value: string | null
  maxLength: number
  readOnly: boolean
  disabled: boolean
  saving: boolean
  onSave: (text: string) => void
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState(value ?? '')
  const [focused, setFocused] = useState(false)

  // Follow the server after a refetch, but never fight the user mid-edit.
  useEffect(() => {
    if (!focused) setDraft(value ?? '')
  }, [value, focused])

  const dirty = draft !== (value ?? '')

  if (readOnly) {
    return (
      <Field label={label}>
        <p className="rounded-xl border border-edge bg-raised px-3 py-2 text-xs leading-relaxed break-words whitespace-pre-wrap text-muted">
          {value || t('common.notRecorded')}
        </p>
      </Field>
    )
  }

  return (
    <Field label={label} hint={hint}>
      <div className="space-y-2">
        <Textarea
          rows={3}
          maxLength={maxLength}
          value={draft}
          disabled={disabled}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(event) => setDraft(event.target.value)}
        />
        {dirty ? (
          <div className="flex items-center justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setDraft(value ?? '')} disabled={saving}>
              {t('common.discard')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={saving}
              disabled={disabled}
              onClick={() => onSave(draft.trim())}
            >
              {t('common.save')}
            </Button>
          </div>
        ) : null}
      </div>
    </Field>
  )
}

function CommentThread({
  comments,
  onSubmit,
}: {
  comments: Comment[]
  onSubmit: (body: string) => Promise<boolean>
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const send = async () => {
    const text = draft.trim()
    if (text === '') {
      setError(t('issues.comment.emptyValidation'))
      return
    }
    setError(null)
    setSending(true)
    const ok = await onSubmit(text)
    setSending(false)
    if (ok) setDraft('')
    else setError(t('issues.comment.failed'))
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void send()
    }
  }

  return (
    <section className="safe-bottom px-4 py-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-xs font-medium tracking-wider text-muted uppercase">{t('audit.activity')}</h3>
        <span className="num text-xs text-faint">{t('issues.comment.count', { count: comments.length })}</span>
      </div>

      {comments.length === 0 ? (
        <p className="text-xs text-muted">{t('issues.comment.empty')}</p>
      ) : (
        <ul className="space-y-3">
          {comments.map((comment) => (
            <li
              key={comment.id}
              className={cn(
                'flex gap-2.5',
                comment.kind === 'status_change' && 'rounded-xl border border-edge bg-raised/50 px-2.5 py-2',
              )}
            >
              <Avatar name={comment.userName} hue={comment.userHue} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-xs font-medium text-ink">{comment.userName}</span>
                  <span className="text-[10px] text-faint" title={formatDateTime(comment.createdAt)}>
                    {formatRelative(comment.createdAt)}
                  </span>
                  {comment.kind === 'status_change' ? (
                    <Badge className="border-brand/30 bg-brand/10 text-brand">{t('issues.comment.statusChange')}</Badge>
                  ) : null}
                  {comment.kind === 'assignment' ? (
                    <Badge className="border-edge bg-raised text-muted">{t('issues.comment.assignment')}</Badge>
                  ) : null}
                </div>
                <p className="mt-0.5 text-xs leading-relaxed break-words whitespace-pre-wrap text-muted">
                  {comment.body}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 border-t border-edge pt-4">
        <Field
          label={t('issues.comment.add')}
          error={error ?? undefined}
          hint={t('issues.comment.hint')}
        >
          <Textarea
            rows={2}
            maxLength={4000}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value)
              if (error) setError(null)
            }}
            onKeyDown={onKeyDown}
            disabled={sending}
          />
        </Field>
        <div className="mt-2 flex justify-end">
          <Button
            size="sm"
            variant="primary"
            loading={sending}
            disabled={draft.trim() === ''}
            onClick={() => void send()}
          >
            {t('issues.comment.submit')}
          </Button>
        </div>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ *
 * Create modal
 * ------------------------------------------------------------------ */

interface CreateForm {
  title: string
  description: string
  severity: Severity
  siteId: string
  assigneeId: string
  dueDate: string
  immediateAction: string
  photoIds: string[]
}

function CreateIssueModal({
  open,
  onClose,
  sites,
  users,
  canAssign,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  sites: Site[]
  users: User[]
  canAssign: boolean
  onCreated: (issue: Issue) => void
}) {
  const { t } = useI18n()
  const [form, setForm] = useState<CreateForm>(emptyForm(''))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // Read through a ref so a background refetch of the site list can never wipe
  // a half-filled form: the reset only runs on the closed -> open transition.
  const sitesRef = useRef(sites)
  sitesRef.current = sites

  useEffect(() => {
    if (!open) return
    const options = sitesRef.current
    setForm(emptyForm(options.length === 1 ? options[0].id : ''))
    setErrors({})
    setFormError(null)
  }, [open])

  const update = (patch: Partial<CreateForm>) => setForm((current) => ({ ...current, ...patch }))

  const submit = async () => {
    const title = form.title.trim()
    if (title.length < 3) {
      setErrors({ title: t('issues.create.titleError') })
      return
    }
    if (!form.siteId) {
      setErrors({ siteId: t('issues.create.siteError') })
      return
    }
    setErrors({})
    setFormError(null)
    setSubmitting(true)
    try {
      const { issue } = await api.post<IssueResponse>('/api/issues', {
        title,
        description: form.description.trim() || null,
        severity: form.severity,
        siteId: form.siteId,
        assigneeId: form.assigneeId || null,
        dueDate: form.dueDate ? toIso(form.dueDate) : null,
        immediateAction: form.immediateAction.trim() || null,
        photoIds: form.photoIds.length > 0 ? form.photoIds : null,
      })
      onCreated(issue)
    } catch (error) {
      if (error instanceof ApiError) {
        setErrors(error.fieldErrors())
        setFormError(error.message)
      } else {
        setFormError(messageOf(error))
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('issues.create.title')}
      description={t('issues.create.description')}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={submitting} onClick={() => void submit()}>
            {t('issues.create.submit')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {formError ? (
          <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {formError}
          </p>
        ) : null}

        <Field label={t('issues.create.whatIsWrong')} required error={errors.title ?? errors._ ?? undefined}>
          <Input
            value={form.title}
            maxLength={200}
            onChange={(event) => update({ title: event.target.value })}
          />
        </Field>

        <Field label={t('issues.create.descriptionField')} hint={t('issues.create.descriptionHint')}>
          <Textarea
            rows={3}
            maxLength={4000}
            value={form.description}
            onChange={(event) => update({ description: event.target.value })}
          />
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('issues.severity')} required>
            <Picker
              value={form.severity}
              onChange={(value) => update({ severity: value as Severity })}
              options={SEVERITY_ORDER.map((level) => ({ value: level, label: severityLabel(level) }))}
            />
          </Field>

          <Field label={t('report.meta.site')} required error={errors.siteId ?? undefined}>
            <Picker
              value={form.siteId}
              onChange={(value) => update({ siteId: value })}
              options={[
                { value: '', label: t('issues.create.selectSite') },
                ...sites.map((site) => ({ value: site.id, label: `${site.name} (${site.code})` })),
              ]}
            />
          </Field>

          {canAssign ? (
            <Field label={t('issues.detail.meta.assignee')} hint={t('issues.create.assigneeHint')}>
              <Picker
                value={form.assigneeId}
                onChange={(value) => update({ assigneeId: value })}
                options={[
                  { value: '', label: t('common.unassigned') },
                  ...users.map((person) => ({
                    value: person.id,
                    label: person.jobTitle ? `${person.name} — ${person.jobTitle}` : person.name,
                  })),
                ]}
              />
            </Field>
          ) : null}

          <Field label={t('run.raise.dueDate')} hint={t('issues.create.dueHint')}>
            <Input
              type="date"
              value={form.dueDate}
              onChange={(event) => update({ dueDate: event.target.value })}
            />
          </Field>
        </div>

        <Field label={t('issues.detail.immediateAction')} hint={t('issues.create.immediateHint')}>
          <Textarea
            rows={2}
            maxLength={2000}
            value={form.immediateAction}
            onChange={(event) => update({ immediateAction: event.target.value })}
          />
        </Field>

        {/* Not a Field: a <label> around the uploader would forward a second
            click to the hidden file input and open the picker twice. */}
        <div>
          <span className="mb-1.5 block text-xs font-medium tracking-wide text-muted uppercase">
            {t('issues.create.photos')}
          </span>
          <PhotoUploader
            photoIds={form.photoIds}
            onChange={(photoIds) => update({ photoIds })}
            entity="issue"
            max={12}
            label={t('photos.addAPhoto')}
          />
        </div>
      </div>
    </Modal>
  )
}

/* ------------------------------------------------------------------ *
 * Small shared pieces
 * ------------------------------------------------------------------ */

function Picker({
  value,
  onChange,
  options,
  disabled,
}: {
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
  disabled?: boolean
}) {
  return (
    <div className="relative">
      <Select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        className="pe-9"
      >
        {options.map((option) => (
          <option key={option.value || 'empty'} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        className="pointer-events-none absolute top-1/2 end-3 size-4 -translate-y-1/2 text-faint"
        aria-hidden
      >
        <path d="m6 8 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  )
}

function WarningIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="size-10">
      <path d="M12 9v4m0 4h.01M10.3 4.3 2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0Z" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function ListIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="size-10">
      <path d="M4 6h16M4 12h16M4 18h10" strokeLinecap="round" />
    </svg>
  )
}

/** Ids are the server's `status` values; `labelKey` is translated at render. */
const STATUS_TABS: { id: StatusTab; labelKey: string }[] = [
  { id: 'all', labelKey: 'issues.tab.all' },
  { id: 'open_group', labelKey: 'issues.tab.openGroup' },
  { id: 'in_progress', labelKey: 'issues.tab.inProgress' },
  { id: 'blocked', labelKey: 'issues.tab.blocked' },
  { id: 'resolved', labelKey: 'issues.tab.resolved' },
  { id: 'closed', labelKey: 'issues.tab.closed' },
]

const SEVERITY_BAR: Record<Severity, string> = {
  critical: 'bg-rose-500',
  high: 'bg-orange-500',
  medium: 'bg-amber-500',
  low: 'bg-sky-500',
}

function normaliseStatus(value: string | null): StatusTab {
  const raw = value ?? 'all'
  return STATUS_TABS.some((tab) => tab.id === raw) ? (raw as StatusTab) : 'all'
}

function normaliseSeverity(value: string | null): Severity | '' {
  const raw = value ?? ''
  return (SEVERITY_ORDER as readonly string[]).includes(raw) ? (raw as Severity) : ''
}

function emptyForm(siteId: string): CreateForm {
  return {
    title: '',
    description: '',
    severity: 'medium',
    siteId,
    assigneeId: '',
    dueDate: '',
    immediateAction: '',
    photoIds: [],
  }
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  return translate('common.somethingWentWrong')
}
