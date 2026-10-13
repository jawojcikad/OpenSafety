import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api'
import { queryKeys } from '../lib/query'
import { useSession } from '../lib/session'
import { useI18n } from '../lib/i18n'
import { useLiveEvents } from '../lib/live'
import {
  formatDuration,
  formatPct,
  formatRelative,
  ISSUE_STATUS_STYLE,
  issueStatusLabel,
  severityLabel,
  SEVERITY_ORDER,
  SEVERITY_STYLE,
  complianceColor,
} from '../lib/format'
import { BarList, Donut, TrendChart, severityColor } from '../components/charts'
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  Progress,
  Skeleton,
  Stat,
  cn,
} from '../components/ui'
import type { Dashboard } from '../lib/types'
import type { LiveEvent } from '../lib/live'

export default function DashboardPage() {
  const { user } = useSession()
  const { t } = useI18n()
  const navigate = useNavigate()
  const [feed, setFeed] = useState<LiveEvent[]>([])

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.dashboard,
    queryFn: () => api.get<Dashboard>('/api/dashboard'),
    refetchInterval: 60_000,
  })

  // Live: prepend a banner when something happens on another device.
  useLiveEvents((event) => {
    setFeed((current) => [event, ...current].slice(0, 4))
  })

  const greeting = useMemo(() => {
    const hour = new Date().getHours()
    if (hour < 12) return t('dashboard.greeting.morning')
    if (hour < 18) return t('dashboard.greeting.afternoon')
    return t('dashboard.greeting.evening')
  }, [t])

  const severitySlices = useMemo(() => {
    const bySeverity = new Map((data?.bySeverity ?? []).map((row) => [row.severity, row.total]))
    return SEVERITY_ORDER.map((severity) => ({
      label: severityLabel(severity),
      value: bySeverity.get(severity) ?? 0,
      color: severityColor(severity),
    })).filter((slice) => slice.value > 0)
  }, [data?.bySeverity])

  const siteBars = useMemo(
    () =>
      (data?.bySite ?? []).map((site) => ({
        label: site.siteName,
        value: site.avgCompliance ?? 0,
        secondary: null,
        color: site.avgCompliance !== null && site.avgCompliance < 75 ? 'bg-amber-500' : 'bg-brand',
      })),
    [data?.bySite],
  )

  if (isLoading || !data) {
    return (
      <div className="space-y-6">
        <PageHeader title={t('nav.dashboard')} subtitle={t('dashboard.subtitle.loading')} />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <Skeleton key={index} className="h-24" />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-72 lg:col-span-2" />
          <Skeleton className="h-72" />
        </div>
      </div>
    )
  }

  const { kpis } = data

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${greeting}, ${user?.name.split(' ')[0] ?? t('dashboard.greetingFallback')}`}
        subtitle={
          <span className="text-muted">
            {t('dashboard.weekSummary', {
              count: kpis.inspectionsThisWeek,
              inspections: kpis.inspectionsThisWeek,
              issues: kpis.openIssues,
            })}
          </span>
        }
        action={
          <>
            <Button variant="secondary" onClick={() => navigate('/issues?assignee=me')}>
              {t('dashboard.myActions')}
              {kpis.myOpen > 0 ? <Badge className="border-rose-500/30 bg-rose-500/15 text-rose-300">{kpis.myOpen}</Badge> : null}
            </Button>
            <Button variant="primary" onClick={() => navigate('/inspections?new=1')}>
              {t('dashboard.newInspection')}
            </Button>
          </>
        }
      />

      {feed.length > 0 ? (
        <div className="space-y-1.5">
          {feed.map((event) => (
            <div
              key={event.id}
              className="animate-in-up flex items-center gap-2 rounded-xl border border-brand/30 bg-brand/10 px-3 py-2 text-xs text-brand"
            >
              <span className="size-1.5 animate-pulse-soft rounded-full bg-brand" />
              {t('dashboard.livePrefix')} {(event.data.summary as string) ?? event.type}
            </div>
          ))}
        </div>
      ) : null}

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label={t('dashboard.kpi.openActions')}
          value={kpis.openIssues}
          hint={kpis.overdue > 0 ? t('dashboard.kpi.openActionsOverdue', { count: kpis.overdue }) : t('dashboard.kpi.nothingOverdue')}
          tone={kpis.overdue > 0 ? 'fail' : 'default'}
        />
        <Stat
          label={t('dashboard.kpi.criticalOpen')}
          value={kpis.criticalOpen}
          hint={kpis.criticalOpen > 0 ? t('dashboard.kpi.needsAttention') : t('dashboard.kpi.allClear')}
          tone={kpis.criticalOpen > 0 ? 'fail' : 'pass'}
        />
        <Stat
          label={t('dashboard.kpi.avgCompliance')}
          value={formatPct(kpis.avgCompliance, 1)}
          hint={t('dashboard.kpi.onRecord', { count: kpis.totalInspections })}
          tone={kpis.avgCompliance !== null && kpis.avgCompliance >= 85 ? 'pass' : 'warn'}
        />
        <Stat
          label={t('dashboard.kpi.thisWeek')}
          value={kpis.inspectionsThisWeek}
          hint={t('dashboard.kpi.criticalFailures', { count: kpis.criticalFailures })}
          tone="brand"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title={t('dashboard.complianceTrend')}
            subtitle={t('dashboard.complianceTrendSubtitle')}
            action={
              <Link to="/inspections" className="text-xs text-brand hover:underline">
                {t('dashboard.allInspections')}
              </Link>
            }
          />
          <div className="p-5">
            <TrendChart points={data.trend} />
            <div className="mt-4 grid grid-cols-3 gap-3 border-t border-edge pt-4">
              <div>
                <p className="text-[10px] tracking-wider text-faint uppercase">{t('dashboard.bestDay')}</p>
                <p className="num mt-0.5 text-sm text-ink">
                  {formatPct(
                    Math.max(...data.trend.map((point) => point.avgCompliance ?? 0), 0),
                    1,
                  )}
                </p>
              </div>
              <div>
                <p className="text-[10px] tracking-wider text-faint uppercase">{t('dashboard.criticalFails14')}</p>
                <p className="num mt-0.5 text-sm text-ink">
                  {data.trend.reduce((sum, point) => sum + point.criticalFails, 0)}
                </p>
              </div>
              <div>
                <p className="text-[10px] tracking-wider text-faint uppercase">{t('dashboard.inspections14')}</p>
                <p className="num mt-0.5 text-sm text-ink">
                  {data.trend.reduce((sum, point) => sum + point.total, 0)}
                </p>
              </div>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader
            title={t('dashboard.openActionsCard')}
            subtitle={t('dashboard.bySeverity')}
            action={
              <Link to="/issues" className="text-xs text-brand hover:underline">
                {t('dashboard.board')}
              </Link>
            }
          />
          <div className="p-5">
            {severitySlices.length > 0 ? (
              <Donut slices={severitySlices} centerValue={String(kpis.openIssues)} centerLabel={t('dashboard.centerLabel')} />
            ) : (
              <EmptyState title={t('dashboard.nothingOpen')} description={t('dashboard.everyActionClosed')} />
            )}

            <div className="mt-5 space-y-2 border-t border-edge pt-4">
              {data.byStatus
                .filter((row) => row.total > 0)
                .map((row) => (
                  <div key={row.status} className="flex items-center justify-between gap-3 text-xs">
                    <Badge className={ISSUE_STATUS_STYLE[row.status]}>{issueStatusLabel(row.status)}</Badge>
                    <span className="num text-muted">{row.total}</span>
                  </div>
                ))}
            </div>
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title={t('dashboard.complianceBySite')} subtitle={t('dashboard.complianceBySiteSubtitle')} />
          <div className="p-5">
            <BarList data={siteBars} formatValue={(value) => formatPct(value, 1)} />
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader
            title={t('dashboard.recentInspections')}
            action={
              <Link to="/inspections" className="text-xs text-brand hover:underline">
                {t('dashboard.viewAll')}
              </Link>
            }
          />
          {data.recentInspections.length === 0 ? (
            <EmptyState
              title={t('dashboard.noInspectionsYet')}
              description={t('dashboard.noInspectionsYetBody')}
              action={
                <Button variant="primary" size="sm" onClick={() => navigate('/inspections?new=1')}>
                  {t('dashboard.startInspection')}
                </Button>
              }
            />
          ) : (
            <ul className="divide-y divide-edge">
              {data.recentInspections.map((inspection) => (
                <li key={inspection.id}>
                  <Link
                    to={inspection.status === 'in_progress' || inspection.status === 'draft' ? `/inspections/${inspection.id}/run` : `/inspections/${inspection.id}`}
                    className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-raised/50"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm text-ink">{inspection.title}</span>
                        {inspection.hasCriticalFail ? (
                          <Badge className={SEVERITY_STYLE.critical}>{t('dashboard.criticalFail')}</Badge>
                        ) : null}
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-faint">
                        {inspection.code} · {inspection.siteName} · {formatRelative(inspection.startedAt)}
                        {inspection.durationSec ? ` · ${formatDuration(inspection.durationSec)}` : ''}
                      </p>
                    </div>
                    <div className="w-24 shrink-0">
                      <p className={cn('num text-end text-sm font-semibold', complianceColor(inspection.compliancePct))}>
                        {formatPct(inspection.compliancePct)}
                      </p>
                      {inspection.status === 'in_progress' || inspection.status === 'draft' ? (
                        <Progress value={inspection.progress} className="mt-1" />
                      ) : null}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title={t('dashboard.needsAttentionCard')}
            subtitle={t('dashboard.needsAttentionSubtitle')}
            action={
              <Link to="/issues" className="text-xs text-brand hover:underline">
                {t('dashboard.allActions')}
              </Link>
            }
          />
          {data.recentIssues.length === 0 ? (
            <EmptyState title={t('dashboard.queueClear')} description={t('dashboard.queueClearBody')} />
          ) : (
            <ul className="divide-y divide-edge">
              {data.recentIssues.map((issue) => (
                <li key={issue.id}>
                  <Link to={`/issues/${issue.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-raised/50">
                    <Badge className={SEVERITY_STYLE[issue.severity]}>{severityLabel(issue.severity)}</Badge>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-ink">{issue.title}</p>
                      <p className="truncate text-[11px] text-faint">
                        {issue.code} · {issue.siteName} · {issue.isOverdue ? t('dashboard.overdue') : t('format.openDays', { count: issue.daysOpen })}
                      </p>
                    </div>
                    {issue.assigneeName ? (
                      <Avatar name={issue.assigneeName} size="xs" />
                    ) : (
                      <span className="text-[10px] text-faint">{t('dashboard.unassignedLower')}</span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title={t('dashboard.activity')} subtitle={t('dashboard.activitySubtitle')} />
          <ul className="max-h-80 divide-y divide-edge overflow-y-auto">
            {data.activity.map((entry) => (
              <li key={entry.id} className="flex gap-3 px-5 py-2.5">
                <Avatar name={entry.actorName} size="xs" hue={200 + (entry.actorName.charCodeAt(0) % 120)} />
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-ink">{entry.summary}</p>
                  <p className="mt-0.5 text-[10px] text-faint">
                    {formatRelative(entry.at)} · <span className="font-mono">{entry.action}</span>
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  )
}
