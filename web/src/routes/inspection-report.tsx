import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '../lib/api'
import { queryKeys } from '../lib/query'
import { useSession } from '../lib/session'
import { withTenantQuery } from '../lib/tenant'
import { useI18n } from '../lib/i18n'
import { flatten, type AnswerDraft } from '../lib/checklist'
import {
  statusLabel,
  formatDateTime,
  formatDuration,
  formatPct,
  issueStatusLabel,
  ISSUE_STATUS_STYLE,
  severityLabel,
  SEVERITY_STYLE,
} from '../lib/format'
import { ScoreRing } from '../components/charts'
import { PhotoGallery } from '../components/photos'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  Progress,
  Textarea,
  cn,
  useToast,
} from '../components/ui'
import type { Answer, Inspection, InspectionSnapshot, Issue } from '../lib/types'

interface DetailResponse {
  inspection: Inspection & { snapshot: InspectionSnapshot }
  answers: Answer[]
  issues: Issue[]
  evidence?: {
    reportDigest: string
    auditSeq: number | null
    auditAction: string | null
    auditHash: string | null
    auditAt: string | null
  }
}

export default function InspectionReportPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const queryClient = useQueryClient()
  const { canVerify, hasPermission } = useSession()
  const canCreate = hasPermission('inspection:create')
  const canRun = hasPermission('inspection:run')
  const canManage = hasPermission('inspection:manage')
  const { t } = useI18n()
  const [notesOpen, setNotesOpen] = useState(false)
  const [notes, setNotes] = useState('')
  const [closeOpen, setCloseOpen] = useState(false)

  const { data, isLoading, isError, error } = useQuery({
    queryKey: queryKeys.inspection(id),
    queryFn: () => api.get<DetailResponse>(`/api/inspections/${id}`),
  })

  const rows = useMemo(() => (data ? flatten(data.inspection.snapshot) : []), [data])

  const drafts = useMemo(() => {
    const map = new Map<string, AnswerDraft>()
    for (const answer of data?.answers ?? []) {
      map.set(answer.itemId, {
        value: answer.value,
        compliant: answer.compliant,
        na: answer.na,
        note: answer.note ?? '',
        photoIds: answer.photoIds ?? [],
        clientUpdatedAt: answer.clientUpdatedAt,
        saved: true,
        saving: false,
      })
    }
    return map
  }, [data?.answers])

  const saveNotes = useMutation({
    mutationFn: (value: string) => api.patch(`/api/inspections/${id}`, { notes: value }),
    onSuccess: () => {
      setNotesOpen(false)
      void queryClient.invalidateQueries({ queryKey: queryKeys.inspection(id) })
      toast.push(t('report.notesSaved'), 'success')
    },
    onError: (caught) => toast.push(caught instanceof Error ? caught.message : 'Failed', 'error'),
  })

  const closeInspection = useMutation({
    mutationFn: () => api.patch(`/api/inspections/${id}`, { status: 'closed' }),
    onSuccess: () => {
      setCloseOpen(false)
      void queryClient.invalidateQueries({ queryKey: queryKeys.inspection(id) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.inspections() })
      toast.push(t('inspections.closed'), 'success')
    },
  })

  const repeat = useMutation({
    mutationFn: () => api.post<{ inspection: Inspection }>(`/api/inspections/${id}/duplicate`),
    onSuccess: (result) => navigate(`/inspections/${result.inspection.id}/run`),
  })

  if (isLoading) return <LoadingBlock label={t('report.loading')} />

  if (isError || !data) {
    return (
      <div className="py-10 text-center">
        <p className="text-sm text-muted">
          {error instanceof ApiError ? error.message : t('report.notFound')}
        </p>
        <Button className="mt-4" onClick={() => navigate('/inspections')}>
          {t('run.backToInspections')}
        </Button>
      </div>
    )
  }

  const { inspection, issues } = data
  const snapshot = inspection.snapshot
  const failures = rows.filter((row) => drafts.get(row.item.id)?.compliant === false)
  const naCount = rows.filter((row) => drafts.get(row.item.id)?.na).length
  const answered = rows.filter((row) => {
    const draft = drafts.get(row.item.id)
    if (!draft) return false
    if (draft.na) return true
    const { value } = draft
    if (value === null || value === undefined) return false
    if (Array.isArray(value)) return value.length > 0
    return String(value).trim() !== ''
  }).length

  return (
    <div className="mx-auto max-w-4xl">
      <div className="no-print">
        <PageHeader
          back={
            <Link to="/inspections" className="text-xs text-muted hover:text-ink">
              {t('report.backLink')}
            </Link>
          }
          title={inspection.title}
          subtitle={
            <span className="flex flex-wrap items-center gap-2 text-muted">
              <span className="font-mono text-xs">{inspection.code}</span>
              <span>·</span>
              <span>{inspection.siteName}</span>
              <span>·</span>
              <span>{formatDateTime(inspection.submittedAt ?? inspection.startedAt)}</span>
            </span>
          }
          action={
            <>
              <Button variant="ghost" onClick={() => window.print()}>
                {t('common.print')}
              </Button>
              <a href={withTenantQuery(`/api/inspections/${inspection.id}/export.csv`)} download>
                <Button variant="ghost">{t('report.exportCsv')}</Button>
              </a>
              {canCreate ? (
                <Button variant="secondary" loading={repeat.isPending} onClick={() => repeat.mutate()}>
                  {t('report.reInspect')}
                </Button>
              ) : null}
              {inspection.status === 'submitted' && canManage ? (
                <Button variant="primary" onClick={() => setCloseOpen(true)}>
                  {t('report.closeInspection')}
                </Button>
              ) : null}
              {(inspection.status === 'in_progress' || inspection.status === 'draft') && canRun ? (
                <Button variant="primary" onClick={() => navigate(`/inspections/${inspection.id}/run`)}>
                  {t('report.continue')}
                </Button>
              ) : null}
            </>
          }
        />
      </div>

      {/* Print header */}
      <div className="hidden print:block">
        <p className="text-xs tracking-[0.2em] uppercase">{t('report.printHeader')}</p>
        <h1 className="mt-1 text-xl font-bold">
          {inspection.code} · {inspection.title}
        </h1>
      </div>

      {inspection.hasCriticalFail ? (
        <div className="no-print mb-4 flex items-start gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4">
          <span className="text-xl leading-none text-rose-400">⚠</span>
          <div>
            <p className="text-sm font-medium text-rose-200">{t('report.criticalBanner')}</p>
            <p className="mt-0.5 text-xs text-rose-300/80">
              {t('report.criticalBannerBody', { count: failures.filter((row) => row.item.critical).length })}
            </p>
          </div>
        </div>
      ) : null}

      {/* Summary */}
      <Card className="print-block mb-4">
        <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center">
          <ScoreRing
            value={inspection.compliancePct}
            sublabel={
              inspection.score !== null && inspection.maxScore !== null
                ? t('inspections.pts', { score: inspection.score, max: inspection.maxScore })
                : undefined
            }
          />

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                className={
                  inspection.status === 'submitted'
                    ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                    : inspection.status === 'closed'
                      ? 'border-overlay bg-overlay text-muted'
                      : 'border-brand/30 bg-brand/15 text-brand'
                }
              >
                {statusLabel(inspection.status)}
              </Badge>
              {inspection.hasCriticalFail ? (
                <Badge className={SEVERITY_STYLE.critical}>{t('report.criticalFail')}</Badge>
              ) : null}
              {inspection.scheduledFor ? (
                <Badge className="border-edge bg-raised text-muted">{t('report.scheduled')}</Badge>
              ) : null}
            </div>

            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-3">
              <Meta label={t('report.meta.site')} value={inspection.siteName} sub={inspection.siteCode ?? undefined} />
              <Meta
                label={t('report.meta.template')}
                value={snapshot.templateName}
                sub={`v${snapshot.templateVersion}`}
              />
              <Meta label={t('report.meta.inspector')} value={inspection.inspectorName ?? '—'} />
              <Meta label={t('report.meta.started')} value={formatDateTime(inspection.startedAt)} />
              <Meta label={t('report.meta.duration')} value={formatDuration(inspection.durationSec)} />
              <Meta label={t('report.meta.actionOwner')} value={inspection.assigneeName ?? t('common.unassigned')} />
            </dl>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-px border-t border-edge bg-edge sm:grid-cols-4">
          {[
            { label: t('report.stat.answered'), value: `${answered}/${rows.length}`, tone: 'text-ink' },
            {
              label: t('report.stat.failing'),
              value: failures.length,
              tone: failures.length ? 'text-rose-400' : 'text-ink',
            },
            { label: t('report.stat.notApplicable'), value: naCount, tone: 'text-muted' },
            {
              label: t('report.stat.actionsRaised'),
              value: issues.length,
              tone: issues.length ? 'text-amber-400' : 'text-ink',
            },
          ].map((stat) => (
            <div key={stat.label} className="bg-surface px-4 py-3">
              <p className={cn('num text-lg font-semibold', stat.tone)}>{stat.value}</p>
              <p className="text-[10px] tracking-wider text-faint uppercase">{stat.label}</p>
            </div>
          ))}
        </div>

        {inspection.status === 'in_progress' || inspection.status === 'draft' ? (
          <div className="border-t border-edge p-4">
            <Progress value={inspection.progress} label={<span>{t('report.inProgress')}</span>} />
          </div>
        ) : null}
      </Card>

      {/* Sections */}
      <div className="space-y-4">
        {snapshot.sections.map((section, sectionIndex) => {
          const sectionRows = rows.filter((row) => row.sectionId === section.id)
          const sectionFailures = sectionRows.filter((row) => drafts.get(row.item.id)?.compliant === false)
          return (
            <Card key={section.id} as="section" className="print-block overflow-hidden">
              <div className="flex items-start justify-between gap-3 border-b border-edge px-4 py-3">
                <div className="min-w-0">
                  <p className="text-[10px] tracking-wider text-faint uppercase">
                    {t('report.sectionOf', { index: sectionIndex + 1, total: snapshot.sections.length })}
                  </p>
                  <h2 className="mt-0.5 text-sm font-semibold text-ink">{section.title}</h2>
                </div>
                {sectionFailures.length > 0 ? (
                  <Badge className={SEVERITY_STYLE.high}>
                    {t('report.sectionFails', { count: sectionFailures.length })}
                  </Badge>
                ) : (
                  <Badge className="border-emerald-500/25 bg-emerald-500/10 text-emerald-300">
                    {t('report.allPass')}
                  </Badge>
                )}
              </div>

              <ul className="divide-y divide-edge">
                {sectionRows.map((row) => {
                  const draft = drafts.get(row.item.id)
                  const fail = draft?.compliant === false
                  const na = draft?.na
                  const value = draft?.value
                  const display =
                    value === null || value === undefined
                      ? t('common.none')
                      : Array.isArray(value)
                        ? value.join(', ')
                        : row.item.type === 'yesno'
                          ? value
                            ? t('question.yes')
                            : t('question.no')
                          : String(value)

                  return (
                    <li key={row.item.id} className="px-4 py-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="flex flex-wrap items-center gap-1.5 text-sm text-ink">
                            {row.item.critical ? (
                              <span className="rounded bg-rose-500/20 px-1 text-[9px] font-semibold text-rose-300 uppercase">
                                {t('inspections.critical')}
                              </span>
                            ) : null}
                            {row.item.prompt}
                          </p>
                          {draft?.note ? (
                            <p className="mt-1 border-s-2 border-edge ps-2 text-xs text-muted">{draft.note}</p>
                          ) : null}
                          {draft?.photoIds.length ? (
                            <div className="no-print mt-2">
                              <PhotoGallery photoIds={draft.photoIds} size="sm" />
                            </div>
                          ) : null}
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <span className="text-end text-xs text-ink">
                            {na ? <span className="text-faint">{t('report.itemNa')}</span> : display}
                          </span>
                          <span
                            className={cn(
                              'flex size-6 items-center justify-center rounded-full text-[11px] font-bold',
                              na
                                ? 'bg-overlay text-faint'
                                : fail
                                  ? 'bg-rose-500/20 text-rose-300'
                                  : draft?.compliant === true
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : 'bg-overlay text-faint',
                            )}
                            title={
                              na
                                ? t('report.itemNotApplicable')
                                : fail
                                  ? t('report.itemFailed')
                                  : t('report.itemPassed')
                            }
                          >
                            {na ? '–' : fail ? '✕' : '✓'}
                          </span>
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </Card>
          )
        })}
      </div>

      {/* Corrective actions */}
      <Card as="section" className="print-block mt-4">
        <CardHeader
          title={t('report.actionsTitle')}
          subtitle={t('report.actionsSubtitle', { count: issues.length })}
        />
        {issues.length === 0 ? (
          <EmptyState title={t('report.noActions')} description={t('report.noActionsBody')} />
        ) : (
          <ul className="divide-y divide-edge">
            {issues.map((issue) => (
              <li key={issue.id}>
                <Link to={`/issues/${issue.id}`} className="no-print flex items-center gap-3 px-4 py-3 hover:bg-raised/50">
                  <Badge className={SEVERITY_STYLE[issue.severity]}>{severityLabel(issue.severity)}</Badge>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-ink">{issue.title}</p>
                    <p className="text-[11px] text-faint">
                      {issue.code} · {issue.assigneeName ?? t('report.unassignedLower')}
                      {issue.dueDate ? ` · ${t('report.dueAt', { when: formatDateTime(issue.dueDate) })}` : ''}
                    </p>
                  </div>
                  <Badge className={ISSUE_STATUS_STYLE[issue.status]}>{issueStatusLabel(issue.status)}</Badge>
                </Link>
                <div className="hidden px-4 py-2 text-sm print:block">
                  [{issue.severity}] {issue.code} — {issue.title} ({issueStatusLabel(issue.status)})
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Notes */}
      <Card as="section" className="print-block mt-4">
        <CardHeader
          title={t('report.summaryTitle')}
          action={
            inspection.status !== 'closed' && canRun ? (
              <Button
                size="sm"
                variant="ghost"
                className="no-print"
                onClick={() => {
                  setNotes(inspection.notes ?? '')
                  setNotesOpen(true)
                }}
              >
                {t(inspection.notes ? 'report.edit' : 'report.addNote')}
              </Button>
            ) : null
          }
        />
        <div className="p-4 text-sm leading-relaxed whitespace-pre-wrap text-muted">
          {inspection.notes?.trim() || t('report.noSummary')}
        </div>
      </Card>

      {/* Cryptographic evidence seal (rendered on screen and in PDF/print exports) */}
      {data.evidence ? (
        <Card as="section" className="print-block mt-4">
          <CardHeader
            title={t('report.evidence.title')}
            subtitle={
              data.evidence.auditSeq !== null
                ? `seq #${data.evidence.auditSeq} · ${data.evidence.auditAction ?? inspection.status}`
                : inspection.code
            }
          />
          <dl className="grid gap-3 p-4 text-xs sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-[10px] tracking-wider text-faint uppercase">{t('report.evidence.digest')}</dt>
              <dd className="mt-1 break-all font-mono text-[11px] text-ink">{data.evidence.reportDigest}</dd>
            </div>
            {data.evidence.auditHash ? (
              <div className="min-w-0">
                <dt className="text-[10px] tracking-wider text-faint uppercase">{t('report.evidence.auditHash')}</dt>
                <dd className="mt-1 break-all font-mono text-[11px] text-ink">{data.evidence.auditHash}</dd>
              </div>
            ) : null}
          </dl>
        </Card>
      ) : null}

      <p className="no-print mt-6 text-center text-[11px] text-faint">
        {inspection.code} · {t('report.generatedAt', { when: formatDateTime(new Date()) })} · Fieldward
      </p>

      {/* Edit notes */}
      <Modal
        open={notesOpen}
        onClose={() => setNotesOpen(false)}
        title={t('report.summaryTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setNotesOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" loading={saveNotes.isPending} onClick={() => saveNotes.mutate(notes)}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <Field label={t('report.notesField')} hint={t('report.notesHint')}>
          <Textarea rows={5} value={notes} onChange={(event) => setNotes(event.target.value)} />
        </Field>
      </Modal>

      {/* Close confirmation */}
      <Modal
        open={closeOpen}
        onClose={() => setCloseOpen(false)}
        title={t('report.closeTitle')}
        description={t('report.closeDescription')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCloseOpen(false)}>
              {t('report.keepOpen')}
            </Button>
            <Button variant="primary" loading={closeInspection.isPending} onClick={() => closeInspection.mutate()}>
              {t('report.closeInspection')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          {t('report.openActionsWarning', {
            count: issues.filter((issue) => issue.status !== 'closed' && issue.status !== 'not_required').length,
            extra: canVerify ? t('report.openActionsManagerHint') : '.',
          })}
        </p>
      </Modal>
    </div>
  )
}

function Meta({ label, value, sub }: { label: string; value: string | null; sub?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] tracking-wider text-faint uppercase">{label}</dt>
      <dd className="truncate text-ink">
        {value ?? '—'}
        {sub ? <span className="ms-1 text-[10px] text-faint">{sub}</span> : null}
      </dd>
    </div>
  )
}
