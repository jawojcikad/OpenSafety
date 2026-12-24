import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '../lib/api'
import { queryKeys } from '../lib/query'
import { useSession } from '../lib/session'
import { useI18n } from '../lib/i18n'
import { cacheInspection, getCachedInspection, saveAnswer, submitInspection } from '../lib/offline'
import {
  answerText,
  computeProgress,
  draftFromAnswer,
  emptyDraft,
  flatten,
  type AnswerDraft,
  type FlatItem,
} from '../lib/checklist'
import {
  formatDateTime,
  formatDuration,
  formatPct,
  formatRelative,
  roleLabel,
  SEVERITY_ORDER,
  severityLabel,
  toDateInput,
  toIso,
} from '../lib/format'
import { Question } from '../components/question'
import { PhotoUploader } from '../components/photos'
import {
  Badge,
  Button,
  Card,
  Field,
  Input,
  LoadingBlock,
  Modal,
  Progress,
  Select,
  Spinner,
  Textarea,
  cn,
  useToast,
} from '../components/ui'
import type { Answer, Inspection, InspectionSnapshot, Site, User } from '../lib/types'

interface InspectionDetail {
  inspection: Inspection & { snapshot: InspectionSnapshot }
  answers: Answer[]
  issues: { id: string; code: string; title: string; status: string; severity: string }[]
}

export default function InspectionRunPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const toast = useToast()
  const queryClient = useQueryClient()
  const { user } = useSession()
  const { t } = useI18n()

  const [drafts, setDraftsState] = useState<Record<string, AnswerDraft>>({})
  const draftsRef = useRef<Record<string, AnswerDraft>>({})
  /** Single writer for the draft map: ref stays the source of truth for reads. */
  const commitDrafts = useCallback(
    (updater: (current: Record<string, AnswerDraft>) => Record<string, AnswerDraft>) => {
      const next = updater(draftsRef.current)
      draftsRef.current = next
      setDraftsState(next)
    },
    [],
  )
  const [showNotes, setShowNotes] = useState<Record<string, boolean>>({})
  const [cached, setCached] = useState<boolean>(false)
  const [submitOpen, setSubmitOpen] = useState(false)
  const [submitNotes, setSubmitNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [requiredMissing, setRequiredMissing] = useState(0)
  const [issueFor, setIssueFor] = useState<FlatItem | null>(null)
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [elapsed, setElapsed] = useState(0)

  const debounceTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const query = useQuery({
    queryKey: queryKeys.inspection(id),
    queryFn: async () => {
      try {
        const detail = await api.get<InspectionDetail>(`/api/inspections/${id}`)
        await cacheInspection(detail)
        return detail
      } catch (error) {
        if (error instanceof ApiError && error.isOffline) {
          const offline = await getCachedInspection(id)
          if (offline) {
            setCached(true)
            return offline.payload as InspectionDetail
          }
        }
        throw error
      }
    },
    staleTime: 0,
  })

  const { data: users } = useQuery({
    queryKey: queryKeys.users(),
    queryFn: () => api.get<{ users: User[] }>('/api/users'),
    enabled: Boolean(user && user.role !== 'inspector'),
  })

  const { data: sites } = useQuery({
    queryKey: queryKeys.sites(),
    queryFn: () => api.get<{ sites: Site[] }>('/api/sites'),
  })

  const inspection = query.data?.inspection
  const snapshot = inspection?.snapshot
  const rows = useMemo(() => (snapshot ? flatten(snapshot) : []), [snapshot])
  const progress = useMemo(
    () => (snapshot ? computeProgress(snapshot, drafts) : null),
    [snapshot, drafts],
  )

  // Seed local drafts from the server answers (once per inspection).
  const seeded = useRef<string | null>(null)
  useEffect(() => {
    if (!query.data || seeded.current === id) return
    seeded.current = id
    const initial: Record<string, AnswerDraft> = {}
    for (const row of rows) initial[row.item.id] = emptyDraft()
    for (const answer of query.data.answers) {
      if (initial[answer.itemId]) initial[answer.itemId] = draftFromAnswer(answer)
    }
    draftsRef.current = initial
    setDraftsState(initial)
    setSubmitNotes(query.data.inspection.notes ?? '')
  }, [query.data, id, rows])

  // Live duration while the inspection is open.
  useEffect(() => {
    if (!inspection || inspection.status !== 'in_progress') return
    const timer = setInterval(() => {
      setElapsed(Math.round((Date.now() - new Date(inspection.startedAt).getTime()) / 1000))
    }, 1000)
    return () => clearInterval(timer)
  }, [inspection])

  // Hold the latest debounced draft per item so submit/unmount flushes instead of dropping them.
  const pendingDrafts = useRef<Map<string, AnswerDraft>>(new Map())

  // Flush debounced writes when leaving the page.
  useEffect(() => {
    const timers = debounceTimers.current
    const pending = pendingDrafts.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
      for (const [itemId, draft] of pending.entries()) {
        void saveAnswer(id, itemId, {
          value: draft.value,
          compliant: draft.compliant,
          na: draft.na,
          note: draft.note ? draft.note : null,
          photoIds: draft.photoIds,
          clientUpdatedAt: draft.clientUpdatedAt,
        }).catch(() => undefined)
      }
      pending.clear()
    }
  }, [id])

  const persist = useCallback(
    async (itemId: string, draft: AnswerDraft) => {
      commitDrafts((current) => ({ ...current, [itemId]: { ...draft, saving: true, error: undefined } }))
      try {
        const result = await saveAnswer(id, itemId, {
          value: draft.value,
          compliant: draft.compliant,
          na: draft.na,
          note: draft.note ? draft.note : null,
          photoIds: draft.photoIds,
          clientUpdatedAt: draft.clientUpdatedAt,
        })

        commitDrafts((current) => {
          const existing = current[itemId]
          if (!existing) return current
          if (result.conflict) {
            return {
              ...current,
              [itemId]: { ...draftFromAnswer(result.answer), conflict: true, error: t('run.keptNewer') },
            }
          }
          return {
            ...current,
            [itemId]: { ...existing, saving: false, saved: true, conflict: false, error: undefined },
          }
        })

        void queryClient.invalidateQueries({ queryKey: queryKeys.inspections() })
      } catch (error) {
        const message = error instanceof Error ? error.message : t('run.saveFailed')
        commitDrafts((current) => {
          const existing = current[itemId]
          return existing ? { ...current, [itemId]: { ...existing, saving: false, saved: false, error: message } } : current
        })
      }
    },
    [id, queryClient, commitDrafts, t],
  )

  /** Optimistic local update, then a debounced write. */
  const onChange = useCallback(
    (itemId: string, patch: Partial<AnswerDraft>) => {
      const previous = draftsRef.current[itemId] ?? emptyDraft()
      const next: AnswerDraft = {
        ...previous,
        ...patch,
        clientUpdatedAt: new Date().toISOString(),
        saved: false,
        saving: true,
      }
      commitDrafts((current) => ({ ...current, [itemId]: next }))

      const timer = debounceTimers.current.get(itemId)
      if (timer) clearTimeout(timer)
      pendingDrafts.current.set(itemId, next)
      debounceTimers.current.set(
        itemId,
        setTimeout(() => {
          debounceTimers.current.delete(itemId)
          pendingDrafts.current.delete(itemId)
          void persist(itemId, next)
        }, 350),
      )
    },
    [persist, commitDrafts],
  )

  const jumpTo = (itemId: string) => {
    document.getElementById(`q-${itemId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  const unsavedCount = Object.values(drafts).filter((draft) => !draft.saved).length

  const doSubmit = async (force = false) => {
    if (!inspection) return
    // Flush every pending debounced answer so taps made right before Submit are never lost.
    for (const timer of debounceTimers.current.values()) clearTimeout(timer)
    debounceTimers.current.clear()
    const toFlush = [...pendingDrafts.current.entries()]
    pendingDrafts.current.clear()

    setSubmitting(true)
    try {
      if (toFlush.length > 0) {
        await Promise.all(toFlush.map(([itemId, draft]) => persist(itemId, draft)))
      }
      const result = await submitInspection(id, {
        notes: submitNotes.trim() || null,
        force,
        autoRaise: true,
      })
      setRequiredMissing(0)
      setSubmitOpen(false)
      void queryClient.invalidateQueries({ queryKey: queryKeys.inspections() })
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      const raised = (result as { issuesRaised?: number }).issuesRaised ?? 0
      toast.push(
        raised > 0 ? t('run.submitResult', { count: raised }) : t('run.submitted'),
        'success',
      )
      navigate(`/inspections/${id}`, { replace: true })
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) {
        const details = error.details as { requiredMissing?: number } | undefined
        setRequiredMissing(details?.requiredMissing ?? 1)
      } else {
        toast.push(error instanceof Error ? error.message : t('run.submitError'), 'error')
      }
    } finally {
      setSubmitting(false)
    }
  }

  if (query.isLoading) return <LoadingBlock label={t('run.loading')} />

  if (query.isError || !inspection || !snapshot || !progress) {
    return (
      <div className="py-10 text-center">
        <p className="text-sm text-muted">
          {query.error instanceof Error ? query.error.message : t('run.notFound')}
        </p>
        <Button className="mt-4" onClick={() => navigate('/inspections')}>
          {t('run.backToInspections')}
        </Button>
      </div>
    )
  }

  const readOnly = inspection.status === 'submitted' || inspection.status === 'closed'
  const sectionGroups = snapshot.sections.map((section) => ({
    section,
    rows: rows.filter((row) => row.sectionId === section.id),
  }))

  return (
    <div className="mx-auto max-w-5xl">
      {/* Sticky header */}
      <div className="sticky top-0 z-30 -mx-4 mb-4 border-b border-edge bg-canvas/92 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => navigate('/inspections')}
                className="text-xs text-muted hover:text-ink"
              >
                {t('run.backLink')}
              </button>
              <span className="text-[11px] text-faint">{inspection.code}</span>
              {readOnly ? (
                <Badge className="border-emerald-500/30 bg-emerald-500/15 text-emerald-300">{t('run.badgeSubmitted')}</Badge>
              ) : (
                <Badge className="border-brand/30 bg-brand/15 text-brand" dot>
                  {t('run.badgeInProgress')}
                </Badge>
              )}
              {cached ? (
                <Badge className="border-amber-500/30 bg-amber-500/15 text-amber-300">{t('run.badgeOfflineCopy')}</Badge>
              ) : null}
            </div>
            <h1 className="mt-1 truncate text-base font-semibold text-ink">{inspection.title}</h1>
            <p className="truncate text-[11px] text-faint">
              {inspection.siteName} · {snapshot.templateName} v{snapshot.templateVersion} ·{' '}
              {t('format.started', { when: formatRelative(inspection.startedAt) })}
              {!readOnly && elapsed > 0 ? ` · ${formatDuration(elapsed)}` : ''}
            </p>
          </div>

          <div className="shrink-0 text-end">
            <p className="num text-lg font-semibold text-ink">{progress.answered}/{progress.total}</p>
            <p className="text-[10px] text-faint">{t('run.answered')}</p>
          </div>
        </div>

        <Progress
          value={progress.progress}
          className="mt-2.5"
          barClassName={progress.criticalFailures > 0 ? 'bg-rose-500' : 'bg-brand'}
        />

        {/* Section jump chips */}
        <div className="scrollbar-none mt-2.5 flex gap-1.5 overflow-x-auto pb-0.5">
          {sectionGroups.map(({ section, rows: sectionRows }) => {
            const sectionAnswered = sectionRows.filter((row) => {
              const draft = drafts[row.item.id]
              return draft && (draft.na || draft.value !== null)
            }).length
            const complete = sectionAnswered === sectionRows.length
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => jumpTo(sectionRows[0]?.item.id ?? '')}
                className={cn(
                  'flex shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition-colors',
                  complete
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-edge bg-raised text-muted hover:text-ink',
                )}
              >
                {section.title}
                <span className="num text-[10px] opacity-70">
                  {sectionAnswered}/{sectionRows.length}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {readOnly ? (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3">
          <p className="text-sm text-emerald-200">
            {t('run.readOnlyBanner', { when: formatRelative(inspection.submittedAt) })}
          </p>
          <Button size="sm" variant="secondary" onClick={() => navigate(`/inspections/${id}`)}>
            {t('run.openReport')}
          </Button>
        </div>
      ) : null}

      {/* Questions */}
      <div className="space-y-4 pb-28">
        {sectionGroups.map(({ section, rows: sectionRows }) => (
          <Card key={section.id} as="section">
            <div className="border-b border-edge px-4 py-3">
              <h2 className="text-sm font-semibold text-ink">{section.title}</h2>
              {section.description ? (
                <p className="mt-0.5 text-xs text-muted">{section.description}</p>
              ) : null}
            </div>

            <div className="divide-y divide-edge">
              {sectionRows.map((row, index) => {
                const draft = drafts[row.item.id]
                return (
                  <div key={row.item.id} className="px-4 py-4">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="num text-[10px] text-faint">
                        {index + 1} / {sectionRows.length}
                      </span>
                      <div className="flex items-center gap-2">
                        {draft?.saving ? (
                          <span className="flex items-center gap-1 text-[10px] text-faint">
                            <Spinner className="size-3" /> {t('run.saving')}
                          </span>
                        ) : null}
                        {draft && !draft.saved && !draft.saving ? (
                          <span className="text-[10px] text-amber-400">{t('run.unsaved')}</span>
                        ) : null}
                        {draft?.error ? (
                          <button
                            type="button"
                            title={t('run.retryTitle')}
                            onClick={() => draft && persist(row.item.id, draft)}
                            className="text-[10px] text-rose-400 hover:underline"
                          >
                            {draft.error} · {t('run.retrySuffix')}
                          </button>
                        ) : null}
                        {!readOnly ? (
                          <button
                            type="button"
                            onClick={() => setIssueFor(row)}
                            className="text-[10px] text-brand hover:underline"
                          >
                            {t('run.raiseAction')}
                          </button>
                        ) : null}
                      </div>
                    </div>

                    <Question
                      item={row.item}
                      draft={draft}
                      disabled={readOnly}
                      inspectorName={user?.name}
                      showNote={Boolean(showNotes[row.item.id])}
                      onToggleNote={() =>
                        setShowNotes((current) => ({ ...current, [row.item.id]: !current[row.item.id] }))
                      }
                      onChange={(patch) => onChange(row.item.id, patch)}
                    />
                  </div>
                )
              })}
            </div>
          </Card>
        ))}
      </div>

      {/* Sticky action bar */}
      <div className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-edge bg-surface/95 px-4 py-3 backdrop-blur lg:bottom-0">
        <div className="mx-auto flex max-w-5xl items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => setSummaryOpen(true)} className="shrink-0">
            {t('run.summary')}
          </Button>

          <div className="min-w-0 flex-1">
            <Progress
              value={progress.progress}
              barClassName={progress.criticalFailures > 0 ? 'bg-rose-500' : 'bg-brand'}
            />
            <p className="mt-1 truncate text-[10px] text-faint">
              {unsavedCount > 0
                ? t('run.unsavedChanges', { count: unsavedCount })
                : t('run.answeredOf', { answered: progress.answered, total: progress.total })}
              {progress.failures > 0 ? ` · ${t('run.failingCount', { count: progress.failures })}` : ''}
              {progress.requiredMissing > 0
                ? ` · ${t('run.requiredLeft', { count: progress.requiredMissing })}`
                : ''}
            </p>
          </div>

          {readOnly ? (
            <Button variant="primary" onClick={() => navigate(`/inspections/${id}`)}>
              {t('run.viewReport')}
            </Button>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setSummaryOpen(true)} className="hidden sm:inline-flex">
                {t('run.review')}
              </Button>
              <Button
                variant="primary"
                loading={submitting}
                onClick={() => {
                  if (progress.requiredMissing > 0) setRequiredMissing(progress.requiredMissing)
                  setSubmitOpen(true)
                }}
              >
                {t('run.submit')}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Submit confirmation */}
      <Modal
        open={submitOpen}
        onClose={() => setSubmitOpen(false)}
        title={t('run.submitTitle')}
        description={`${inspection.code} · ${inspection.siteName}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setSubmitOpen(false)}>
              {t('run.keepEditing')}
            </Button>
            {requiredMissing > 0 ? (
              <Button variant="danger" loading={submitting} onClick={() => void doSubmit(true)}>
                {t('run.submitAnyway')}
              </Button>
            ) : null}
            <Button variant="success" loading={submitting} disabled={requiredMissing > 0} onClick={() => void doSubmit(false)}>
              {t('run.submitAndRaise')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {requiredMissing > 0 ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              {t('run.requiredWarning', { count: requiredMissing })}
            </div>
          ) : null}

          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-xl border border-edge bg-raised p-3 text-center">
              <p className="num text-xl font-semibold text-ink">{progress.answered}</p>
              <p className="text-[10px] text-faint uppercase">{t('run.answered')}</p>
            </div>
            <div className="rounded-xl border border-edge bg-raised p-3 text-center">
              <p className="num text-xl font-semibold text-ink">{progress.failures}</p>
              <p className="text-[10px] text-faint uppercase">{t('run.failing')}</p>
            </div>
            <div className="rounded-xl border border-edge bg-raised p-3 text-center">
              <p className="num text-xl font-semibold text-ink">{formatPct(progress.compliancePct)}</p>
              <p className="text-[10px] text-faint uppercase">{t('run.score')}</p>
            </div>
          </div>

          {progress.criticalFailures > 0 ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              {t('run.criticalWarning', { count: progress.criticalFailures })}
            </div>
          ) : null}

          <Field label={t('run.summaryLabel')} hint={t('run.summaryHint')}>
            <Textarea
              rows={3}
              value={submitNotes}
              onChange={(event) => setSubmitNotes(event.target.value)}
              placeholder={t('run.summaryPlaceholder')}
            />
          </Field>
        </div>
      </Modal>

      {/* Live summary panel */}
      <Modal
        open={summaryOpen}
        onClose={() => setSummaryOpen(false)}
        title={t('run.checklistSummary')}
        description={t('run.checklistSummaryDescription', {
          answered: progress.answered,
          total: progress.total,
          progress: progress.progress,
        })}
        size="lg"
        footer={
          <Button variant="primary" onClick={() => setSummaryOpen(false)}>
            {t('run.backToChecklist')}
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-4 gap-2">
            {[
              { label: t('report.stat.answered'), value: `${progress.answered}/${progress.total}`, tone: 'text-ink' },
              {
                label: t('report.stat.failing'),
                value: progress.failures,
                tone: progress.failures ? 'text-rose-400' : 'text-ink',
              },
              {
                label: t('run.criticalFails'),
                value: progress.criticalFailures,
                tone: progress.criticalFailures ? 'text-rose-400' : 'text-ink',
              },
              { label: t('run.score'), value: formatPct(progress.compliancePct), tone: 'text-brand' },
            ].map((stat) => (
              <div key={stat.label} className="rounded-xl border border-edge bg-raised p-2.5 text-center">
                <p className={cn('num text-base font-semibold', stat.tone)}>{stat.value}</p>
                <p className="text-[9px] tracking-wide text-faint uppercase">{stat.label}</p>
              </div>
            ))}
          </div>

          {sectionGroups.map(({ section, rows: sectionRows }) => (
            <div key={section.id}>
              <p className="mb-1.5 text-xs font-semibold tracking-wide text-muted uppercase">{section.title}</p>
              <ul className="divide-y divide-edge overflow-hidden rounded-xl border border-edge">
                {sectionRows.map((row) => {
                  const draft = drafts[row.item.id]
                  const fail = draft && !draft.na && draft.compliant === false
                  return (
                    <li key={row.item.id} className="flex items-center gap-2 bg-surface px-3 py-2 text-xs">
                      <span
                        className={cn(
                          'size-2 shrink-0 rounded-full',
                          fail
                            ? 'bg-rose-500'
                            : draft?.na
                              ? 'bg-slate-500'
                              : draft?.compliant === true
                                ? 'bg-emerald-500'
                                : 'bg-overlay',
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate text-ink">{row.item.prompt}</span>
                      <span
                        className={cn(
                          'max-w-[40%] shrink-0 truncate text-[11px]',
                          fail ? 'text-rose-300' : 'text-muted',
                        )}
                      >
                        {answerText(draft, row.item)}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </div>
      </Modal>

      <RaiseIssueModal
        row={issueFor}
        inspection={inspection}
        sites={sites?.sites ?? []}
        users={users?.users ?? []}
        onClose={() => setIssueFor(null)}
        onCreated={() => {
          setIssueFor(null)
          void queryClient.invalidateQueries({ queryKey: queryKeys.inspections() })
        }}
      />
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Raise a corrective action from a question
 * ------------------------------------------------------------------ */

function RaiseIssueModal({
  row,
  inspection,
  sites,
  users,
  onClose,
  onCreated,
}: {
  row: FlatItem | null
  inspection: Inspection
  sites: Site[]
  users: User[]
  onClose: () => void
  onCreated: () => void
}) {
  const toast = useToast()
  const { t } = useI18n()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [severity, setSeverity] = useState('medium')
  const [assigneeId, setAssigneeId] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [photoIds, setPhotoIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!row) return
    setTitle(row.item.prompt)
    setDescription(t('run.raise.defaultDescription', { code: inspection.code, prompt: row.item.prompt }))
    setSeverity(row.item.critical ? 'critical' : 'medium')
    setAssigneeId(inspection.assigneeId ?? '')
    const days = row.item.critical ? 1 : 7
    setDueDate(toDateInput(new Date(Date.now() + days * 86_400_000)))
    setPhotoIds([])
  }, [row, inspection])

  const submit = async () => {
    if (!row) return
    setBusy(true)
    try {
      await api.post('/api/issues', {
        title: title.trim(),
        description: description.trim() || null,
        severity,
        siteId: inspection.siteId,
        inspectionId: inspection.id,
        itemId: row.item.id,
        prompt: row.item.prompt,
        assigneeId: assigneeId || null,
        dueDate: toIso(dueDate),
        photoIds,
        clientId: `ins-${inspection.id}-${row.item.id}`,
      })
      toast.push(t('run.raise.success'), 'success')
      onCreated()
    } catch (error) {
      toast.push(error instanceof Error ? error.message : t('run.raise.error'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={Boolean(row)}
      onClose={onClose}
      title={t('run.raise.title')}
      description={t('run.raise.description')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()} disabled={title.trim().length < 3}>
            {t('run.raise.submit')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t('run.raise.titleField')} required>
          <Input value={title} onChange={(event) => setTitle(event.target.value)} />
        </Field>
        <Field label={t('run.raise.descriptionField')}>
          <Textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('run.raise.severity')}>
            <Select value={severity} onChange={(event) => setSeverity(event.target.value)}>
              {SEVERITY_ORDER.map((level) => (
                <option key={level} value={level}>
                  {severityLabel(level)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('run.raise.dueDate')}>
            <Input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
          </Field>
        </div>
        <Field
          label={t('run.raise.assignTo')}
          hint={users.length === 0 ? t('run.raise.assignHint') : undefined}
        >
          <Select value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)}>
            <option value="">{t('common.unassigned')}</option>
            {users.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.name} — {roleLabel(candidate.role)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('run.raise.photos')}>
          <PhotoUploader photoIds={photoIds} entity="issue" onChange={setPhotoIds} />
        </Field>
        <p className="text-[11px] text-faint">
          {t('run.raise.linkedTo', {
            code: inspection.code,
            when: formatDateTime(inspection.startedAt),
          })}
        </p>
      </div>
    </Modal>
  )
}
