import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, qs } from '../lib/api'
import { queryKeys } from '../lib/query'
import { translate, useI18n } from '../lib/i18n'
import { formatDate, formatDateTime, formatRelative, formatTime } from '../lib/format'
import {
  Avatar,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  cn,
  useToast,
} from '../components/ui'
import type { AuditEntry } from '../lib/types'

interface AuditPage1 {
  entries: AuditEntry[]
  actions: string[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

const PAGE_SIZES = [25, 50, 100] as const

interface Filters {
  q: string
  action: string
  entity: string
  entityId: string
  userId: string
  from: string
  to: string
}

const emptyFilters: Filters = {
  q: '',
  action: '',
  entity: '',
  entityId: '',
  userId: '',
  from: '',
  to: '',
}

const ENTITY_STYLE: Record<string, string> = {
  site: 'border-brand/30 bg-brand/15 text-brand',
  inspection: 'border-sky-500/30 bg-sky-500/15 text-sky-300',
  issue: 'border-rose-500/30 bg-rose-500/15 text-rose-300',
  user: 'border-info/30 bg-info/15 text-info',
  template: 'border-amber-500/30 bg-amber-500/15 text-amber-300',
  comment: 'border-edge bg-raised text-muted',
  auth: 'border-edge bg-raised text-muted',
}

function entityStyle(entity: string): string {
  return ENTITY_STYLE[entity] ?? 'border-edge bg-raised text-muted'
}

function actorHue(name: string): number {
  return 200 + (name.charCodeAt(0) % 120)
}

/** Local-midnight bounds so a day range covers the whole day. */
function startOfDay(date: string): string | null {
  return date ? new Date(`${date}T00:00:00`).toISOString() : null
}

function endOfDay(date: string): string | null {
  return date ? new Date(`${date}T23:59:59.999`).toISOString() : null
}

function csvCell(value: string): string {
  // Neutralise spreadsheet formula injection (=, +, -, @, tab, CR) on client exports too.
  const safe = /^[\t\r ]*[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

function downloadCsv(entries: AuditEntry[], filename: string) {
  const header = ['Time', 'Actor', 'Action', 'Entity', 'Entity id', 'Summary', 'Meta']
  const lines = [
    header.join(','),
    ...entries.map((entry) =>
      [
        entry.at,
        entry.actorName,
        entry.action,
        entry.entity,
        entry.entityId ?? '',
        entry.summary,
        entry.meta ? JSON.stringify(entry.meta) : '',
      ]
        .map((cell) => csvCell(cell))
        .join(','),
    ),
  ]
  // The BOM keeps Excel from mangling non-ASCII names.
  const blob = new Blob(['\uFEFF', lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

function dayLabel(date: Date): string {
  const today = new Date()
  const yesterday = new Date(today.getTime() - 86_400_000)
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  if (sameDay(date, today)) return translate('audit.today')
  if (sameDay(date, yesterday)) return translate('audit.yesterday')
  return formatDate(date.toISOString())
}

export default function AuditPage() {
  const toast = useToast()
  const { t } = useI18n()
  const [filters, setFilters] = useState<Filters>(emptyFilters)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<number>(50)
  const [entities, setEntities] = useState<string[]>([])

  const set = (patch: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...patch }))
    setPage(1)
  }

  const params = useMemo(
    () => ({
      q: filters.q,
      action: filters.action,
      entity: filters.entity,
      entityId: filters.entityId,
      userId: filters.userId,
      from: startOfDay(filters.from),
      to: endOfDay(filters.to),
      page,
      pageSize,
    }),
    [filters, page, pageSize],
  )

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: queryKeys.audit(params),
    queryFn: () => api.get<AuditPage1>(`/api/audit${qs(params)}`),
    placeholderData: (previous) => previous,
  })

  const entries = data?.entries ?? []

  // The API filters on entity but does not return the entity list, so remember
  // what the log actually contains as pages arrive.
  useEffect(() => {
    setEntities((current) => {
      const next = new Set(current)
      for (const entry of entries) next.add(entry.entity)
      return next.size === current.length ? current : [...next].sort()
    })
  }, [entries])

  const days = useMemo(() => {
    const groups: { key: string; label: string; items: AuditEntry[] }[] = []
    for (const entry of entries) {
      const date = new Date(entry.at)
      const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
      const last = groups.at(-1)
      if (last && last.key === key) last.items.push(entry)
      else groups.push({ key, label: dayLabel(date), items: [entry] })
    }
    return groups
  }, [entries])

  // The chips show the raw `action`/`entity` values — those are server enums
  // that must not be rewritten — wrapped in translated framing text.
  const activeFilters = [
    filters.action
      ? { key: 'action', label: t('audit.filterAction', { value: filters.action }), clear: () => set({ action: '' }) }
      : null,
    filters.entity
      ? { key: 'entity', label: t('audit.filterEntity', { value: filters.entity }), clear: () => set({ entity: '' }) }
      : null,
    filters.entityId
      ? { key: 'entityId', label: t('audit.filterRecord', { value: filters.entityId }), clear: () => set({ entityId: '' }) }
      : null,
    filters.userId
      ? {
          key: 'userId',
          label: t('audit.filterActor', {
            value: data?.entries.find((e) => e.userId === filters.userId)?.actorName ?? filters.userId,
          }),
          clear: () => set({ userId: '' }),
        }
      : null,
    filters.from || filters.to
      ? {
          key: 'range',
          label: t('audit.filterRange', {
            from: filters.from || t('audit.filterStart'),
            to: filters.to || t('audit.filterNow'),
          }),
          clear: () => set({ from: '', to: '' }),
        }
      : null,
  ].filter((item): item is { key: string; label: string; clear: () => void } => item !== null)

  const total = data?.total ?? 0
  const totalPages = data?.totalPages ?? 1
  const currentPage = data?.page ?? 1
  const firstRow = total === 0 ? 0 : (currentPage - 1) * (data?.pageSize ?? pageSize) + 1
  const lastRow = firstRow + entries.length - 1

  const exportCsv = () => {
    if (entries.length === 0) return
    downloadCsv(entries, `audit-log-${new Date().toISOString().slice(0, 10)}.csv`)
    toast.push(t('audit.exportedToast', { count: entries.length }), 'success')
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('audit.title')}
        subtitle={
          <span className="text-muted">
            {t('audit.subtitle', {
              matching: total > 0 ? t('audit.subtitleMatching', { count: total }) : '',
            })}
          </span>
        }
        action={
          <Button onClick={exportCsv} disabled={entries.length === 0}>
            {t('audit.exportCsv')}
          </Button>
        }
      />

      <Card>
        <CardHeader
          title={t('audit.filters')}
          subtitle={t('audit.filtersSubtitle')}
          action={
            activeFilters.length > 0 ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setFilters(emptyFilters)
                  setPage(1)
                }}
              >
                {t('common.resetAll')}
              </Button>
            ) : null
          }
        />
        <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t('common.search')} className="sm:col-span-2 lg:col-span-2">
            <Input
              value={filters.q}
              onChange={(event) => set({ q: event.target.value })}
              placeholder={t('audit.searchPlaceholder')}
              aria-label={t('audit.searchAria')}
              inputMode="search"
            />
          </Field>
          <Field label={t('audit.action')}>
            <Select value={filters.action} onChange={(event) => set({ action: event.target.value })}>
              <option value="">{t('audit.allActions')}</option>
              {(data?.actions ?? []).map((action) => (
                <option key={action} value={action}>
                  {action}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('audit.entity')}>
            <Select value={filters.entity} onChange={(event) => set({ entity: event.target.value })}>
              <option value="">{t('audit.allEntities')}</option>
              {entities.map((entity) => (
                <option key={entity} value={entity}>
                  {entity}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('audit.from')}>
            <Input
              type="date"
              value={filters.from}
              max={filters.to || undefined}
              onChange={(event) => set({ from: event.target.value })}
              aria-label={t('audit.fromAria')}
            />
          </Field>
          <Field label={t('audit.to')}>
            <Input
              type="date"
              value={filters.to}
              min={filters.from || undefined}
              onChange={(event) => set({ to: event.target.value })}
              aria-label={t('audit.toAria')}
            />
          </Field>
          <Field label={t('audit.rowsPerPage')} className="lg:col-span-2">
            <Select
              value={String(pageSize)}
              onChange={(event) => {
                setPageSize(Number(event.target.value))
                setPage(1)
              }}
            >
              {PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {t('audit.perPage', { count: size })}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {activeFilters.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-edge px-4 py-3">
            {activeFilters.map((filter) => (
              <button
                key={filter.key}
                type="button"
                onClick={filter.clear}
                title={t('audit.removeFilter')}
                className="inline-flex items-center gap-1.5 rounded-full border border-brand/30 bg-brand/10 px-2.5 py-1 text-[11px] text-brand transition-colors hover:bg-brand/20"
              >
                {filter.label}
                <span aria-hidden>×</span>
              </button>
            ))}
          </div>
        ) : null}
      </Card>

      <Card>
        <CardHeader
          title={t('audit.activity')}
          subtitle={total > 0 ? t('audit.showing', { from: firstRow, to: lastRow, total }) : t('audit.nothingRecorded')}
          action={
            isFetching && !isLoading ? (
              <span className="text-[11px] text-faint">{t('common.updating')}</span>
            ) : null
          }
        />

        {isLoading ? (
          <div className="divide-y divide-edge">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="flex gap-3 px-5 py-4">
                <Skeleton className="size-7 shrink-0 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3.5 w-3/5" />
                  <Skeleton className="h-3 w-1/4" />
                </div>
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="m-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3">
            <p className="text-sm text-rose-100">{t('audit.loadError', { message: error.message })}</p>
            <Button size="sm" className="mt-3" onClick={() => void refetch()}>
              {t('common.tryAgain')}
            </Button>
          </div>
        ) : entries.length === 0 ? (
          <EmptyState
            title={t('audit.empty')}
            description={t('audit.emptyBody')}
            action={
              <Button
                onClick={() => {
                  setFilters(emptyFilters)
                  setPage(1)
                }}
              >
                {t('audit.resetFilters')}
              </Button>
            }
          />
        ) : (
          <div>
            {days.map((day) => (
              <section key={day.key}>
                <div className="sticky top-14 z-10 flex items-center gap-3 border-y border-edge bg-surface/95 px-5 py-2 backdrop-blur lg:top-0">
                  <span className="text-[11px] font-semibold tracking-wider text-ink uppercase">
                    {day.label}
                  </span>
                  <span className="h-px flex-1 bg-edge" />
                  <span className="num text-[11px] text-faint">
                    {t('audit.events', { count: day.items.length })}
                  </span>
                </div>
                <ul className="divide-y divide-edge">
                  {day.items.map((entry) => (
                    <li key={entry.id} className="px-5 py-3.5 transition-colors hover:bg-raised/40">
                      <div className="flex gap-3">
                        <Avatar name={entry.actorName} hue={actorHue(entry.actorName)} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <p className="text-sm text-ink">{entry.summary}</p>
                            <code className="rounded-md border border-edge bg-raised px-1.5 py-px font-mono text-[10px] text-muted">
                              {entry.action}
                            </code>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-faint">
                            <span title={formatDateTime(entry.at)}>{formatRelative(entry.at)}</span>
                            <span aria-hidden>·</span>
                            <span className="num">{formatTime(entry.at)}</span>
                            <span aria-hidden>·</span>
                            <button
                              type="button"
                              onClick={() => set({ entity: entry.entity })}
                              title={t('audit.filterByEntity')}
                              className={cn(
                                'rounded-full border px-1.5 py-px text-[10px] transition-opacity hover:opacity-80',
                                entityStyle(entry.entity),
                              )}
                            >
                              {entry.entity}
                            </button>
                            {entry.entityId ? (
                              <button
                                type="button"
                                onClick={() => set({ entityId: entry.entityId ?? '' })}
                                title={t('audit.filterByRecord')}
                                className="num truncate font-mono text-[10px] text-muted underline-offset-2 hover:text-ink hover:underline"
                              >
                                {entry.entityId}
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => entry.userId && set({ userId: entry.userId })}
                              disabled={!entry.userId}
                              title={t('audit.filterByActor')}
                              className="underline-offset-2 hover:text-ink hover:underline disabled:no-underline disabled:opacity-60"
                            >
                              {entry.actorName}
                            </button>
                          </div>
                          {entry.meta && Object.keys(entry.meta).length > 0 ? (
                            <details className="mt-2">
                              <summary className="cursor-pointer text-[11px] text-faint hover:text-muted">
                                {t('audit.metadata')}
                              </summary>
                              <pre className="mt-1.5 overflow-x-auto rounded-lg border border-edge bg-raised/70 p-2.5 font-mono text-[10px] leading-relaxed whitespace-pre-wrap text-muted">
                                {JSON.stringify(entry.meta, null, 2)}
                              </pre>
                            </details>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}

            <div className="flex items-center justify-between gap-3 border-t border-edge px-5 py-3">
              <span className="num text-[11px] text-faint">
                {t('audit.pageOf', { page: currentPage, total: totalPages })}
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((value) => Math.max(1, value - 1))}
                >
                  {t('audit.previous')}
                </Button>
                <Button
                  size="sm"
                  disabled={currentPage >= totalPages}
                  onClick={() => setPage((value) => value + 1)}
                >
                  {t('audit.next')}
                </Button>
              </div>
            </div>
          </div>
        )}
      </Card>
    </div>
  )
}
