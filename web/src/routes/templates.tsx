import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, api, qs } from '../lib/api'
import { queryKeys } from '../lib/query'
import { useSession } from '../lib/session'
import { translate, useI18n } from '../lib/i18n'
import { formatDate, formatDuration, formatRelative, itemTypeLabel } from '../lib/format'
import { QrLabel, useQrTarget } from '../components/qr'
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
  Select,
  Skeleton,
  Textarea,
  Toggle,
  cn,
  useToast,
} from '../components/ui'
import type { ItemType, TemplateItem, TemplateSection, TemplateSummary } from '../lib/types'

/* ------------------------------------------------------------------ *
 * Local draft model
 *
 * The editor works on a local copy so reordering or typing never round-trips
 * to the server. `id` is carried through for rows that came from the API; rows
 * created in the editor have no id and the server mints one on save.
 * ------------------------------------------------------------------ */

interface DraftItem {
  key: string
  id: string | null
  prompt: string
  guidance: string
  type: ItemType
  required: boolean
  allowNa: boolean
  weight: number
  critical: boolean
  minPass: number | null
  maxValue: number | null
  options: string[]
  passOptions: string[]
}

interface DraftSection {
  key: string
  id: string | null
  title: string
  description: string
  items: DraftItem[]
}

interface Draft {
  name: string
  description: string
  category: string
  sections: DraftSection[]
}

const ITEM_TYPES: ItemType[] = ['yesno', 'rating', 'choice', 'number', 'text', 'date', 'photo', 'signature']

/** Rough seconds an inspector needs per question, used for the duration estimate. */
const ITEM_SECONDS: Record<ItemType, number> = {
  yesno: 15,
  rating: 20,
  choice: 20,
  number: 20,
  text: 45,
  date: 20,
  photo: 30,
  signature: 25,
}

const SECTION_OVERHEAD_SEC = 10

let keySeq = 0
const nextKey = (): string => {
  keySeq += 1
  return `k${keySeq}`
}

const newItem = (): DraftItem => ({
  key: nextKey(),
  id: null,
  prompt: '',
  guidance: '',
  type: 'yesno',
  required: true,
  allowNa: true,
  weight: 1,
  critical: false,
  minPass: null,
  maxValue: null,
  options: [],
  passOptions: [],
})

const newSection = (): DraftSection => ({
  key: nextKey(),
  id: null,
  title: '',
  description: '',
  items: [],
})

const toDraftItem = (item: TemplateItem): DraftItem => ({
  key: nextKey(),
  id: item.id,
  prompt: item.prompt,
  guidance: item.guidance ?? '',
  type: item.type,
  required: item.required,
  allowNa: item.allowNa,
  weight: item.weight,
  critical: item.critical,
  minPass: item.minPass ?? null,
  maxValue: item.maxValue ?? null,
  options: item.options ? [...item.options] : [],
  passOptions: item.passOptions ? [...item.passOptions] : [],
})

const toDraftSection = (section: TemplateSection): DraftSection => ({
  key: nextKey(),
  id: section.id,
  title: section.title,
  description: section.description ?? '',
  items: section.items.map(toDraftItem),
})

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

/** Numeric input handler that never lets NaN or an empty box reach the draft. */
const readNumber = (value: string, fallback: number): number => {
  if (value.trim() === '') return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

/** Swaps an entry with its neighbour; a no-op at the edges. */
const move = <T,>(list: T[], from: number, to: number): T[] => {
  if (to < 0 || to >= list.length) return list
  const next = [...list]
  const [row] = next.splice(from, 1)
  next.splice(to, 0, row)
  return next
}

interface Problem {
  message: string
  sectionKey: string | null
  itemKey: string | null
}

/** First blocking problem, pointed at the field that caused it. */
function findProblem(draft: Draft): Problem | null {
  if (!draft.name.trim()) {
    return { message: translate('templates.editor.nameRequired'), sectionKey: null, itemKey: null }
  }
  for (const section of draft.sections) {
    if (!section.title.trim()) {
      return { message: `Section ${draft.sections.indexOf(section) + 1} needs a title.`, sectionKey: section.key, itemKey: null }
    }
    for (const item of section.items) {
      if (!item.prompt.trim()) {
        return {
          message: translate('templates.editor.promptRequired', { section: section.title.trim() }),
          sectionKey: section.key,
          itemKey: item.key,
        }
      }
      if (item.type === 'choice' && item.options.every((option) => !option.trim())) {
        return {
          message: translate('templates.editor.optionRequired', { prompt: item.prompt.trim() }),
          sectionKey: section.key,
          itemKey: item.key,
        }
      }
    }
  }
  return null
}

function estimateSeconds(sections: DraftSection[]): number {
  return sections.reduce(
    (total, section) =>
      total + SECTION_OVERHEAD_SEC + section.items.reduce((sum, item) => sum + ITEM_SECONDS[item.type], 0),
    0,
  )
}

/** Rounded-up duration label; an empty template has nothing to estimate. */
function estimateLabel(sections: DraftSection[]): string {
  const seconds = estimateSeconds(sections)
  const questions = sections.reduce((total, section) => total + section.items.length, 0)
  if (questions === 0) return '—'
  return formatDuration(Math.max(60, Math.ceil(seconds / 60) * 60))
}

function Icon({ name }: { name: 'up' | 'down' | 'trash' | 'copy' | 'archive' | 'qr' | 'pencil' }) {
  const paths: Record<typeof name, string> = {
    up: 'm6 12 4-4 4 4M10 8v8',
    down: 'm6 12 4 4 4-4M10 4v8',
    trash: 'M5 7h10M9 7V5h2v2m-4 0 .7 8h4.6L13 7',
    copy: 'M8 8h7v7H8zM13 5H6v7',
    archive: 'M4 7h12v3H4zM6 10v6h8v-6',
    qr: 'M5 5h4v4H5zM11 5h4v4h-4zM5 11h4v4H5zM11 11h2v2h-2zM13 13h2v2h-2z',
    pencil: 'M5 15h3l6-6-3-3-6 6z',
  }
  return (
    <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d={paths[name]} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Square icon button sized for gloved hands. */
function IconButton({
  icon,
  label,
  onClick,
  disabled,
  danger,
}: {
  icon: 'up' | 'down' | 'trash' | 'copy' | 'archive' | 'qr' | 'pencil'
  label: string
  onClick: () => void
  disabled?: boolean
  danger?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex size-9 items-center justify-center rounded-lg border border-edge bg-raised transition-colors',
        'disabled:opacity-35 disabled:pointer-events-none',
        danger ? 'text-rose-400 hover:bg-rose-500/15' : 'text-muted hover:bg-overlay hover:text-ink',
      )}
    >
      <Icon name={icon} />
    </button>
  )
}

/* ------------------------------------------------------------------ *
 * Phone preview of one question
 * ------------------------------------------------------------------ */

function Preview({ item }: { item: DraftItem }) {
  const { t } = useI18n()
  const options = item.options.filter((option) => option.trim())
  // Tinted borders hint at the passing answer; nothing looks pre-selected.
  const chip = 'pointer-events-none rounded-xl border border-edge bg-raised px-3 py-2 text-sm text-muted'
  const passChip = 'pointer-events-none rounded-xl border border-emerald-500/30 bg-raised px-3 py-2 text-sm text-muted'

  let control: ReactNode
  switch (item.type) {
    case 'yesno':
      control = (
        <div className="grid grid-cols-2 gap-2">
          <span className={cn(passChip, 'py-2.5 text-center')}>Yes</span>
          <span className={cn(chip, 'py-2.5 text-center')}>No</span>
        </div>
      )
      break
    case 'rating':
      control = (
        <div className="grid grid-cols-5 gap-1.5">
          {[1, 2, 3, 4, 5].map((value) => (
            <span
              key={value}
              className={cn(chip, 'text-center', item.minPass !== null && value < item.minPass && 'border-rose-500/20')}
            >
              {value}
            </span>
          ))}
        </div>
      )
      break
    case 'choice':
      control = options.length > 0 ? (
        <div className="space-y-1.5">
          {options.map((option) => (
            <span key={option} className={cn(item.passOptions.includes(option) ? passChip : chip, 'block')}>
              {option}
            </span>
          ))}
        </div>
      ) : (
        <span className="text-xs text-faint">{t('templates.preview.optionsEmpty')}</span>
      )
      break
    case 'number':
      control = (
        <span className="block">
          <span className="block h-10 rounded-xl border border-edge bg-raised px-3 py-2 text-sm text-faint">
            {item.maxValue === null
              ? t('templates.preview.reading')
              : t('templates.preview.readingMax', { count: item.maxValue })}
          </span>
        </span>
      )
      break
    case 'text':
      control = <span className="block h-16 rounded-xl border border-edge bg-raised px-3 py-2 text-sm text-faint">{t('templates.preview.text')}</span>
      break
    case 'date':
      control = <span className="block h-10 rounded-xl border border-edge bg-raised px-3 py-2 text-sm text-faint">{t('templates.preview.date')}</span>
      break
    case 'photo':
      control = <span className="block rounded-xl border border-dashed border-edge py-4 text-center text-xs text-faint">{t('templates.preview.photo')}</span>
      break
    case 'signature':
      control = <span className="block rounded-xl border border-dashed border-edge py-4 text-center text-xs text-faint">{t('templates.preview.signature')}</span>
      break
  }

  return (
    <div className="rounded-xl border border-edge bg-canvas/60 p-3">
      <p className="mb-2 text-sm leading-snug text-ink">
        {item.prompt.trim() || t('templates.preview.promptPlaceholder')}
        {item.required ? <span className="ms-1 text-rose-400">*</span> : null}
      </p>
      {control}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Badge>{itemTypeLabel(item.type)}</Badge>
        {item.critical ? <Badge className="border-rose-500/30 bg-rose-500/15 text-rose-300">{t('templates.col.critical')}</Badge> : null}
        {item.allowNa ? <Badge>{t('templates.preview.naAllowed')}</Badge> : null}
        {item.type === 'rating' && item.minPass !== null ? <Badge className="border-brand/30 bg-brand/10 text-brand">{t('templates.preview.passAtLeast', { count: item.minPass })}</Badge> : null}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * QR dialog — fetches the target lazily, then hands over to QrLabel
 * ------------------------------------------------------------------ */

interface TemplateQr {
  url: string
  token: string
}

function QrDialog({ template, onClose }: { template: TemplateSummary; onClose: () => void }) {
  const { t } = useI18n()
  const { data, loading } = useQrTarget<TemplateQr>(() => api.get<TemplateQr>(`/api/templates/${template.id}/qr`), [
    template.id,
  ])

  if (loading) {
    return (
      <Modal open onClose={onClose} title={t('templates.qrLabel')} description={template.name}>
        <LoadingBlock label={t('templates.qr.preparing')} />
      </Modal>
    )
  }

  if (!data) {
    return (
      <Modal open onClose={onClose} title={t('templates.qrLabel')} description={template.name} footer={<Button onClick={onClose}>{t('common.close')}</Button>}>
        <EmptyState title={t('templates.qr.unavailable')} description={t('templates.qr.unavailableBody')} />
      </Modal>
    )
  }

  return (
    <QrLabel
      value={data.url}
      title={template.name}
      subtitle={`v${template.version} · ${template.itemCount} question${template.itemCount === 1 ? '' : 's'}`}
      onClose={onClose}
    />
  )
}

/* ------------------------------------------------------------------ *
 * Editor
 * ------------------------------------------------------------------ */

function TemplateEditor({
  templateId,
  onClose,
}: {
  /** null means "create a new template". */
  templateId: string | null
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const { t } = useI18n()
  const isNew = templateId === null

  const detail = useQuery({
    queryKey: queryKeys.template(templateId ?? 'new'),
    queryFn: () => api.get<{ template: TemplateSummary; sections: TemplateSection[] }>(`/api/templates/${templateId}`),
    enabled: !isNew,
  })

  const [draft, setDraft] = useState<Draft>(() => ({
    name: '',
    description: '',
    category: '',
    sections: [newSection()],
  }))
  const [sectionKey, setSectionKey] = useState<string>(() => draft.sections[0].key)
  const [itemKey, setItemKey] = useState<string | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})
  const [confirmRemove, setConfirmRemove] = useState<DraftSection | null>(null)

  // Seed the draft once the detail arrives. Seeded once per template id so a
  // background refetch can never clobber in-progress edits.
  const seededFor = useRef<string | null>(null)
  useEffect(() => {
    const data = detail.data
    if (isNew || !data || seededFor.current === data.template.id) return
    seededFor.current = data.template.id
    const sections = data.sections.length > 0 ? data.sections.map(toDraftSection) : [newSection()]
    setDraft({
      name: data.template.name,
      description: data.template.description ?? '',
      category: data.template.category ?? '',
      sections,
    })
    setSectionKey(sections[0].key)
    setItemKey(null)
  }, [detail.data, isNew])

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        name: draft.name.trim(),
        description: draft.description.trim() || null,
        category: draft.category.trim() || null,
        sections: draft.sections.map((section) => ({
          ...(section.id ? { id: section.id } : {}),
          title: section.title.trim(),
          description: section.description.trim() || null,
          items: section.items.map((item) => ({
            ...(item.id ? { id: item.id } : {}),
            prompt: item.prompt.trim(),
            guidance: item.guidance.trim() || null,
            type: item.type,
            required: item.required,
            allowNa: item.allowNa,
            weight: item.weight,
            critical: item.critical,
            // Type-specific values are cleared when the type no longer uses them.
            minPass: item.type === 'rating' ? item.minPass : null,
            maxValue: item.type === 'number' ? item.maxValue : null,
            options: item.type === 'choice' ? item.options.map((option) => option.trim()).filter(Boolean) : null,
            // Trimmed to match the options list, otherwise stray spaces break the match.
            passOptions:
              item.type === 'choice'
                ? item.passOptions.map((option) => option.trim()).filter((option) => item.options.some((entry) => entry.trim() === option))
                : null,
          })),
        })),
      }
      return isNew
        ? api.post<{ id: string }>('/api/templates', body)
        : api.put<{ ok: true }>(`/api/templates/${templateId}`, body)
    },
    onSuccess: async () => {
      setProblem(null)
      setServerErrors({})
      await queryClient.invalidateQueries({ queryKey: ['templates'] })
      toast.push(isNew ? t('templates.createdToast') : t('templates.savedToast'), 'success')
      onClose()
    },
    onError: (error: unknown) => {
      if (error instanceof ApiError) {
        setServerErrors(error.fieldErrors())
        toast.push(error.message, 'error')
        return
      }
      toast.push(t('templates.saveError'), 'error')
    },
  })

  const submit = () => {
    const found = findProblem(draft)
    setProblem(found)
    setServerErrors({})
    if (found) {
      if (found.sectionKey) setSectionKey(found.sectionKey)
      if (found.itemKey) setItemKey(found.itemKey)
      return
    }
    save.mutate()
  }

  const section = draft.sections.find((entry) => entry.key === sectionKey) ?? draft.sections[0]
  const sectionIndex = draft.sections.findIndex((entry) => entry.key === section.key)
  const item = section?.items.find((entry) => entry.key === itemKey) ?? null
  const itemIndex = section?.items.findIndex((entry) => entry.key === itemKey) ?? -1

  // A message is shown next to its field; anything not currently on screen
  // (another section or question) is summarised in the banner above the form.
  const problemInline = problem
    ? problem.sectionKey === null
      ? true
      : problem.sectionKey === section.key && (problem.itemKey === null || problem.itemKey === itemKey)
    : true
  const problemBanner = problem && !problemInline ? problem.message : null

  const shownInline = new Set(
    [
      'name',
      'category',
      'description',
      `sections.${sectionIndex}.title`,
      item ? `sections.${sectionIndex}.items.${itemIndex}.prompt` : null,
    ].filter((key): key is string => key !== null),
  )
  const serverBanner = Object.entries(serverErrors).find(([key]) => !shownInline.has(key))?.[1]

  /** Any edit clears the last validation message so it does not linger. */
  const clearProblem = () => {
    setProblem(null)
    setServerErrors({})
  }

  const patchSection = (key: string, patch: Partial<DraftSection>) => {
    clearProblem()
    setDraft((current) => ({
      ...current,
      sections: current.sections.map((entry) => (entry.key === key ? { ...entry, ...patch } : entry)),
    }))
  }

  const patchMeta = (patch: Partial<Omit<Draft, 'sections'>>) => {
    clearProblem()
    setDraft((current) => ({ ...current, ...patch }))
  }

  /** Replaces a section's question list — every question mutation goes through here. */
  const setSectionItems = (key: string, update: (items: DraftItem[]) => DraftItem[]) =>
    patchSection(key, { items: update(draft.sections.find((entry) => entry.key === key)?.items ?? []) })

  const patchItem = (key: string, patch: Partial<DraftItem>) =>
    setSectionItems(section.key, (items) => items.map((entry) => (entry.key === key ? { ...entry, ...patch } : entry)))

  const itemCount = draft.sections.reduce((total, entry) => total + entry.items.length, 0)
  const criticalCount = draft.sections.reduce(
    (total, entry) => total + entry.items.filter((entryItem) => entryItem.critical).length,
    0,
  )

  if (!isNew && detail.isLoading) {
    return (
      <Card>
        <CardHeader title={t('templates.restricted.title')} subtitle={t('templates.loadingEditor')} />
        <div className="space-y-3 p-5">
          <Skeleton className="h-10" />
          <Skeleton className="h-24" />
          <Skeleton className="h-40" />
        </div>
      </Card>
    )
  }

  if (!isNew && detail.isError) {
    return (
      <Card>
        <CardHeader title={t('templates.restricted.title')} subtitle={t('templates.editorLoadError')} />
        <EmptyState
          title={t('templates.templateUnavailable')}
          description={detail.error instanceof ApiError ? detail.error.message : t('templates.listErrorBody')}
          action={<Button onClick={() => void detail.refetch()}>{t('common.retry')}</Button>}
        />
      </Card>
    )
  }

  return (
    <Card as="section">
      <CardHeader
        title={
          isNew
            ? t('templates.editor.titleNew')
            : t('templates.editor.titleEdit', { version: detail.data?.template.version ?? 1 })
        }
        subtitle={
          isNew
            ? t('templates.editor.subtitleNew')
            : `${detail.data?.template.name ?? ''} · ${t('format.saved', { when: formatRelative(detail.data?.template.updatedAt) })}`
        }
        action={
          <Button size="sm" onClick={onClose}>
            {t('common.close')}
          </Button>
        }
      />

      {/* Summary strip — a compact row so it still fits on a 375px screen */}
      <div className="grid grid-cols-3 divide-x divide-edge border-b border-edge">
        <div className="px-4 py-3">
          <p className="text-[10px] font-medium tracking-wider text-muted uppercase">
            {t('templates.editor.summaryQuestions')}
          </p>
          <p className="num mt-0.5 text-xl font-semibold text-ink">{itemCount}</p>
          <p className="text-[10px] text-faint">
            {t('templates.editor.summarySections', { count: draft.sections.length })}
          </p>
        </div>
        <div className="px-4 py-3">
          <p className="text-[10px] font-medium tracking-wider text-muted uppercase">
            {t('templates.editor.summaryCritical')}
          </p>
          <p className={cn('num mt-0.5 text-xl font-semibold', criticalCount > 0 ? 'text-rose-400' : 'text-emerald-400')}>
            {criticalCount}
          </p>
          <p className="text-[10px] text-faint">{t('templates.editor.summaryCriticalHint')}</p>
        </div>
        <div className="px-4 py-3">
          <p className="text-[10px] font-medium tracking-wider text-muted uppercase">
            {t('templates.editor.summaryTime')}
          </p>
          <p className="num mt-0.5 text-xl font-semibold text-brand">{estimateLabel(draft.sections)}</p>
          <p className="text-[10px] text-faint">{t('templates.editor.summaryTimeHint')}</p>
        </div>
      </div>

      <div className="space-y-5 p-5">
        {/* Anything that is not rendered next to its field is summarised here. */}
        {problemBanner || serverBanner ? (
          <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-200">
            {problemBanner ?? serverBanner}
          </p>
        ) : null}

        {/* Template meta */}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={t('templates.editor.name')}
            required
            className="sm:col-span-2"
            error={problem && !problem.sectionKey ? problem.message : serverErrors.name}
          >
            <Input
              value={draft.name}
              onChange={(event) => patchMeta({ name: event.target.value })}
              placeholder={t('templates.editor.namePlaceholder')}
            />
          </Field>
          <Field label={t('templates.editor.category')} error={serverErrors.category}>
            <Input
              value={draft.category}
              onChange={(event) => patchMeta({ category: event.target.value })}
              placeholder={t('templates.editor.categoryPlaceholder')}
            />
          </Field>
          <Field label={t('templates.editor.description')} error={serverErrors.description}>
            <Input
              value={draft.description}
              onChange={(event) => patchMeta({ description: event.target.value })}
              placeholder={t('templates.editor.descriptionPlaceholder')}
            />
          </Field>
        </div>

        {/* Sections */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium tracking-wide text-muted uppercase">{t('templates.editor.sections')}</p>
            <Button
              size="sm"
              onClick={() => {
                clearProblem()
                const created = newSection()
                setDraft((current) => ({ ...current, sections: [...current.sections, created] }))
                setSectionKey(created.key)
                setItemKey(null)
              }}
            >
              {t('templates.editor.addSection')}
            </Button>
          </div>

          {/* Section picker — a scroll strip keeps every section reachable at 375px. */}
          <div className="scrollbar-none -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
            {draft.sections.map((entry, index) => (
              <button
                key={entry.key}
                type="button"
                onClick={() => {
                  setSectionKey(entry.key)
                  setItemKey(null)
                }}
                className={cn(
                  'flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-2 text-xs transition-colors',
                  entry.key === section.key
                    ? 'border-brand/40 bg-brand/10 text-ink'
                    : 'border-edge bg-raised text-muted hover:text-ink',
                )}
              >
                <span className="num text-faint">{index + 1}</span>
                <span className="max-w-[9rem] truncate">{entry.title.trim() || t('templates.editor.untitledSection')}</span>
                <span className="num text-faint">{entry.items.length}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Selected section */}
        {section ? (
          <div className="space-y-4 rounded-xl border border-edge bg-raised/40 p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label={t('templates.editor.sectionTitle')}
                required
                error={
                  problem?.sectionKey === section.key && !problem.itemKey
                    ? problem.message
                    : serverErrors[`sections.${sectionIndex}.title`]
                }
              >
                <Input
                  value={section.title}
                  onChange={(event) => patchSection(section.key, { title: event.target.value })}
                  placeholder={t('templates.editor.sectionTitlePlaceholder')}
                />
              </Field>
              <Field label={t('templates.editor.sectionNotes')} hint={t('templates.editor.sectionNotesHint')}>
                <Input
                  value={section.description}
                  onChange={(event) => patchSection(section.key, { description: event.target.value })}
                />
              </Field>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-edge pt-3">
              <p className="text-xs font-medium tracking-wide text-muted uppercase">
                {t('templates.editor.sections')} · {section.items.length}
              </p>
              <div className="flex items-center gap-1.5">
                <IconButton
                  icon="up"
                  label={t('templates.editor.moveSectionUp')}
                  disabled={sectionIndex <= 0}
                  onClick={() => {
                    clearProblem()
                    setDraft((current) => ({ ...current, sections: move(current.sections, sectionIndex, sectionIndex - 1) }))
                  }}
                />
                <IconButton
                  icon="down"
                  label={t('templates.editor.moveSectionDown')}
                  disabled={sectionIndex >= draft.sections.length - 1}
                  onClick={() => {
                    clearProblem()
                    setDraft((current) => ({ ...current, sections: move(current.sections, sectionIndex, sectionIndex + 1) }))
                  }}
                />
                <IconButton
                  icon="trash"
                  label={t('templates.editor.removeSection')}
                  danger
                  onClick={() => setConfirmRemove(section)}
                />
              </div>
            </div>

            {/* Question list */}
            {section.items.length === 0 ? (
              <EmptyState
                title={t('templates.editor.noQuestions')}
                description={t('templates.editor.noQuestionsBody')}
                action={
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      const created = newItem()
                      setSectionItems(section.key, (items) => [...items, created])
                      setItemKey(created.key)
                    }}
                  >
                    {t('templates.editor.addQuestion')}
                  </Button>
                }
              />
            ) : (
              <ul className="space-y-1.5">
                {section.items.map((entry, index) => (
                  <li key={entry.key}>
                    <button
                      type="button"
                      onClick={() => setItemKey(entry.key)}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 text-start transition-colors',
                        entry.key === itemKey
                          ? 'border-brand/40 bg-brand/10'
                          : 'border-edge bg-raised hover:bg-overlay',
                      )}
                    >
                      <span className="num w-5 shrink-0 text-xs text-faint">{index + 1}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-ink">
                          {entry.prompt.trim() || t('templates.editor.newQuestion')}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-faint">
                          {itemTypeLabel(entry.type)}
                          {entry.critical ? t('templates.editor.criticalSuffix') : ''}
                          {entry.weight !== 1
                            ? t('templates.editor.weightSuffix', { count: entry.weight })
                            : ''}
                        </span>
                      </span>
                      {entry.critical ? <span className="size-1.5 shrink-0 rounded-full bg-rose-400" /> : null}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {section.items.length > 0 ? (
              <Button
                block
                onClick={() => {
                  const created = newItem()
                  setSectionItems(section.key, (items) => [...items, created])
                  setItemKey(created.key)
                }}
              >
                {t('templates.editor.addQuestion')}
              </Button>
            ) : null}

            {/* Selected question editor */}
            {item ? (
              <div className="space-y-4 border-t border-edge pt-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium tracking-wide text-muted uppercase">
                    {t('templates.editor.questionOf', { index: itemIndex + 1, total: section.items.length })}
                  </p>
                  <div className="flex items-center gap-1.5">
                    <IconButton
                      icon="up"
                      label={t('templates.editor.moveQuestionUp')}
                      disabled={itemIndex <= 0}
                      onClick={() => setSectionItems(section.key, (items) => move(items, itemIndex, itemIndex - 1))}
                    />
                    <IconButton
                      icon="down"
                      label={t('templates.editor.moveQuestionDown')}
                      disabled={itemIndex >= section.items.length - 1}
                      onClick={() => setSectionItems(section.key, (items) => move(items, itemIndex, itemIndex + 1))}
                    />
                    <IconButton
                      icon="trash"
                      label={t('templates.editor.removeQuestion')}
                      danger
                      onClick={() => {
                        setSectionItems(section.key, (items) => items.filter((entry) => entry.key !== item.key))
                        setItemKey(null)
                      }}
                    />
                  </div>
                </div>

                <div className="grid gap-3 lg:grid-cols-2">
                  <div className="space-y-3">
                    <Field
                      label={t('templates.editor.question')}
                      required
                      error={
                        problem?.itemKey === item.key
                          ? problem.message
                          : serverErrors[`sections.${sectionIndex}.items.${itemIndex}.prompt`]
                      }
                    >
                      <Textarea
                        rows={2}
                        value={item.prompt}
                        onChange={(event) => patchItem(item.key, { prompt: event.target.value })}
                        placeholder={t('templates.editor.questionPlaceholder')}
                      />
                    </Field>
                    <Field label={t('templates.editor.guidance')} hint={t('templates.editor.guidanceHint')}>
                      <Textarea
                        rows={2}
                        value={item.guidance}
                        onChange={(event) => patchItem(item.key, { guidance: event.target.value })}
                      />
                    </Field>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label={t('templates.editor.type')}>
                        <Select
                          value={item.type}
                          onChange={(event) => patchItem(item.key, { type: event.target.value as ItemType })}
                        >
                          {ITEM_TYPES.map((type) => (
                            <option key={type} value={type}>
                              {itemTypeLabel(type)}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label={t('templates.editor.weight')} hint={t('templates.editor.weightHint')}>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          value={item.weight}
                          onChange={(event) =>
                            patchItem(item.key, { weight: clamp(Math.round(readNumber(event.target.value, 1)), 0, 100) })
                          }
                        />
                      </Field>
                    </div>

                    {item.type === 'rating' ? (
                      <Field
                        label={t('templates.editor.passThreshold')}
                        hint={t('templates.editor.passThresholdHint')}
                      >
                        <Select
                          value={item.minPass === null ? '' : String(item.minPass)}
                          onChange={(event) =>
                            patchItem(item.key, { minPass: event.target.value === '' ? null : Number(event.target.value) })
                          }
                        >
                          <option value="">{t('templates.editor.noThreshold')}</option>
                          {[1, 2, 3, 4, 5].map((value) => (
                            <option key={value} value={value}>
                              {t('templates.editor.passAtOrAbove', { count: value })}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    ) : null}

                    {item.type === 'number' ? (
                      <Field
                        label={t('templates.editor.maxValue')}
                        hint={t('templates.editor.maxValueHint')}
                      >
                        <Input
                          type="number"
                          value={item.maxValue === null ? '' : item.maxValue}
                          onChange={(event) =>
                            patchItem(item.key, { maxValue: event.target.value === '' ? null : readNumber(event.target.value, 0) })
                          }
                        />
                      </Field>
                    ) : null}

                    {item.type === 'choice' ? (
                      <div className="space-y-2">
                        <p className="text-xs font-medium tracking-wide text-muted uppercase">
                          {t('templates.editor.answerOptions')}
                        </p>
                        {item.options.map((option, optionIndex) => (
                          <div key={`${item.key}-opt-${optionIndex}`} className="flex items-center gap-2">
                            <Input
                              value={option}
                              onChange={(event) => {
                                const previous = item.options[optionIndex]
                                const next = [...item.options]
                                next[optionIndex] = event.target.value
                                patchItem(item.key, {
                                  options: next,
                                  // A renamed option keeps its compliant flag.
                                  passOptions: item.passOptions.map((entry) =>
                                    entry === previous ? event.target.value : entry,
                                  ),
                                })
                              }}
                            />
                            <IconButton
                              icon="trash"
                              label={t('templates.editor.removeOption')}
                              danger
                              onClick={() =>
                                patchItem(item.key, {
                                  options: item.options.filter((_, index) => index !== optionIndex),
                                  passOptions: item.passOptions.filter((entry) => entry !== option),
                                })
                              }
                            />
                          </div>
                        ))}
                        <Button size="sm" onClick={() => patchItem(item.key, { options: [...item.options, ''] })}>
                          {t('templates.editor.addOption')}
                        </Button>

                        <p className="pt-1 text-xs font-medium tracking-wide text-muted uppercase">
                          {t('templates.editor.compliantOptions')}
                        </p>
                        {item.options.filter((option) => option.trim()).length === 0 ? (
                          <p className="text-xs text-faint">{t('templates.editor.compliantOptionsEmpty')}</p>
                        ) : (
                          <div className="space-y-1.5">
                            {item.options.map((option, optionIndex) => (
                              <Checkbox
                                key={`${item.key}-pass-${optionIndex}`}
                                label={option || t('templates.editor.untitledOption')}
                                checked={item.passOptions.includes(option)}
                                disabled={!option.trim()}
                                onChange={(event) =>
                                  patchItem(item.key, {
                                    passOptions: event.target.checked
                                      ? [...item.passOptions, option]
                                      : item.passOptions.filter((entry) => entry !== option),
                                  })
                                }
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    ) : null}

                    <div className="grid gap-2 pt-1 sm:grid-cols-3">
                      <Checkbox
                        label={t('common.required')}
                        checked={item.required}
                        onChange={(event) => patchItem(item.key, { required: event.target.checked })}
                      />
                      <Checkbox
                        label={t('templates.editor.allowNa')}
                        checked={item.allowNa}
                        onChange={(event) => patchItem(item.key, { allowNa: event.target.checked })}
                      />
                      <Checkbox
                        label={t('question.critical')}
                        checked={item.critical}
                        onChange={(event) => patchItem(item.key, { critical: event.target.checked })}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-medium tracking-wide text-muted uppercase">
                      {t('templates.editor.preview')}
                    </p>
                    <div className="mx-auto max-w-[280px] rounded-2xl border border-edge bg-canvas p-3">
                      <p className="mb-2 text-center text-[10px] text-faint">
                        {section.title.trim() || t('templates.editor.sections')} · {itemIndex + 1}/
                        {section.items.length}
                      </p>
                      <Preview item={item} />
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-col gap-2 border-t border-edge pt-4 sm:flex-row sm:justify-end">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" loading={save.isPending} onClick={submit}>
            {t(isNew ? 'templates.editor.create' : 'templates.editor.saveChanges')}
          </Button>
        </div>
      </div>

      <Modal
        open={confirmRemove !== null}
        onClose={() => setConfirmRemove(null)}
        title={t('templates.editor.removeSectionTitle')}
        description={
          confirmRemove
            ? t('templates.editor.removeSectionDescription', {
                title: confirmRemove.title.trim() || t('templates.editor.untitledSection'),
              })
            : undefined
        }
        size="sm"
        footer={
          <>
            <Button onClick={() => setConfirmRemove(null)}>{t('common.cancel')}</Button>
            <Button
              variant="danger"
              onClick={() => {
                if (!confirmRemove) return
                const remaining = draft.sections.filter((entry) => entry.key !== confirmRemove.key)
                // The server requires at least one section, so keep an empty one behind.
                const next = remaining.length > 0 ? remaining : [newSection()]
                setDraft((current) => ({ ...current, sections: next }))
                setSectionKey(next[0].key)
                setItemKey(null)
                setConfirmRemove(null)
              }}
            >
              Remove section
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Questions in this section are deleted when you save. Inspections already created keep their own copy.
        </p>
      </Modal>
    </Card>
  )
}

/* ------------------------------------------------------------------ *
 * List
 * ------------------------------------------------------------------ */

function TemplateList() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const { canManageTemplates, isAdmin } = useSession()

  const [search, setSearch] = useState('')
  const [includeArchived, setIncludeArchived] = useState(false)
  const [qrFor, setQrFor] = useState<TemplateSummary | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<TemplateSummary | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)

  const params = { includeArchived }
  const list = useQuery({
    queryKey: queryKeys.templates(params),
    queryFn: () => api.get<{ templates: TemplateSummary[] }>(`/api/templates${qs({ includeArchived: includeArchived ? 1 : 0 })}`),
  })

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['templates'] })

  const duplicate = useMutation({
    mutationFn: (id: string) => api.post<{ id: string; name: string }>(`/api/templates/${id}/duplicate`),
    onSuccess: async (result) => {
      await refresh()
      toast.push(`Duplicated as “${result.name}”`, 'success')
    },
    onError: (error: unknown) =>
      toast.push(error instanceof ApiError ? error.message : t('templates.duplicateError'), 'error'),
  })

  const archive = useMutation({
    mutationFn: ({ id, isArchived }: { id: string; isArchived: boolean }) =>
      api.patch<{ template: TemplateSummary }>(`/api/templates/${id}`, { isArchived }),
    onSuccess: async (result) => {
      await refresh()
      toast.push(t(result.template.isArchived ? 'templates.archivedToast' : 'templates.restoredToast'), 'success')
    },
    onError: (error: unknown) =>
      toast.push(error instanceof ApiError ? error.message : t('templates.archiveError'), 'error'),
  })

  const remove = useMutation({
    mutationFn: (id: string) => api.delete<{ ok: true }>(`/api/templates/${id}`),
    onSuccess: async () => {
      await refresh()
      setConfirmDelete(null)
      setDeleteError(null)
      toast.push(t('templates.deletedToast'), 'success')
    },
    onError: (error: unknown) => {
      // 409: the template has history, so the server refuses a hard delete.
      setDeleteError(error instanceof ApiError ? error.message : t('templates.deleteError'))
    },
  })

  const templates = useMemo(() => {
    const rows = list.data?.templates ?? []
    const needle = search.trim().toLowerCase()
    if (!needle) return rows
    return rows.filter((row) =>
      [row.name, row.category, row.description].some((value) => (value ?? '').toLowerCase().includes(needle)),
    )
  }, [list.data?.templates, search])

  const activeCount = (list.data?.templates ?? []).filter((row) => !row.isArchived).length

  return (
    <Card as="section">
      <CardHeader
        title={t('templates.title')}
        subtitle={
          list.data
            ? `${t('templates.activeCount', { count: activeCount })}${
                includeArchived
                  ? t('templates.archivedCount', { count: list.data.templates.length - activeCount })
                  : ''
              }`
            : t('common.loading')
        }
        action={
          canManageTemplates ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" onClick={() => setLibraryOpen(true)}>
                {t('templates.library.open')}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setImportOpen(true)}>
                {t('templates.import.open')}
              </Button>
              <Button size="sm" variant="primary" onClick={() => navigate('/templates/new')}>
                New template
              </Button>
            </div>
          ) : null
        }
      />

      <div className="grid gap-3 border-b border-edge p-5 sm:grid-cols-[1fr_auto] sm:items-center">
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t('templates.searchPlaceholder')}
          aria-label={t('templates.searchPlaceholder')}
        />
        <Toggle
          checked={includeArchived}
          onChange={setIncludeArchived}
          label={t('templates.showArchived')}
          description={t('templates.showArchivedDesc')}
        />
      </div>

      {list.isLoading ? (
        <div className="grid gap-3 p-5 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-44" />
          ))}
        </div>
      ) : list.isError ? (
        <EmptyState
          title={t('templates.listError')}
          description={list.error instanceof ApiError ? list.error.message : t('templates.listErrorBody')}
          action={<Button onClick={() => void list.refetch()}>{t('common.retry')}</Button>}
        />
      ) : templates.length === 0 ? (
        <EmptyState
          title={t(search ? 'templates.empty.noMatches' : 'templates.empty.none')}
          description={
            search
              ? t('templates.empty.noMatchesBody')
              : t('templates.empty.noneBody')
          }
          action={
            canManageTemplates && !search ? (
              <Button variant="primary" onClick={() => navigate('/templates/new')}>
                {t('templates.createFirst')}
              </Button>
            ) : null
          }
        />
      ) : (
        <ul className="divide-y divide-edge">
          {templates.map((template) => (
            <li key={template.id} className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-sm font-semibold text-ink">{template.name}</h3>
                    <Badge>v{template.version}</Badge>
                    {template.category ? <Badge>{template.category}</Badge> : null}
                    {template.isArchived ? (
                      <Badge className="border-slate-500/30 bg-slate-500/15 text-slate-300">{t('templates.badgeArchived')}</Badge>
                    ) : null}
                  </div>
                  {template.description ? (
                    <p className="mt-1 line-clamp-2 text-xs text-muted">{template.description}</p>
                  ) : null}
                  <p className="mt-1 text-[11px] text-faint">
                    {template.createdByName ?? t('templates.unknownAuthor')} ·{' '}
                    {t('format.updated', { when: formatRelative(template.updatedAt) })} ·{' '}
                    {t('format.created', { date: formatDate(template.createdAt) })}
                  </p>
                </div>
                <div className="flex shrink-0 gap-4 text-end">
                  <div>
                    <p className="num text-lg font-semibold text-ink">{template.itemCount}</p>
                    <p className="text-[10px] tracking-wider text-faint uppercase">{t('templates.col.questions')}</p>
                  </div>
                  <div>
                    <p
                      className={cn(
                        'num text-lg font-semibold',
                        template.criticalCount > 0 ? 'text-rose-400' : 'text-muted',
                      )}
                    >
                      {template.criticalCount}
                    </p>
                    <p className="text-[10px] tracking-wider text-faint uppercase">{t('templates.col.critical')}</p>
                  </div>
                  <div>
                    <p className="num text-lg font-semibold text-ink">{template.timesUsed}</p>
                    <p className="text-[10px] tracking-wider text-faint uppercase">{t('templates.col.used')}</p>
                  </div>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {canManageTemplates ? (
                  <Button size="sm" variant="primary" icon={<Icon name="pencil" />} onClick={() => navigate(`/templates/${template.id}`)}>
                    {t('templates.open')}
                  </Button>
                ) : null}
                <Button size="sm" icon={<Icon name="qr" />} onClick={() => setQrFor(template)}>
                  {t('templates.qrLabel')}
                </Button>
                {canManageTemplates ? (
                  <>
                    <Button
                      size="sm"
                      icon={<Icon name="copy" />}
                      loading={duplicate.isPending && duplicate.variables === template.id}
                      onClick={() => duplicate.mutate(template.id)}
                    >
                      {t('templates.duplicate')}
                    </Button>
                    <Button
                      size="sm"
                      icon={<Icon name="archive" />}
                      onClick={() => archive.mutate({ id: template.id, isArchived: !template.isArchived })}
                    >
                      {t(template.isArchived ? 'templates.unarchive' : 'templates.archive')}
                    </Button>
                  </>
                ) : null}
                {isAdmin ? (
                  <Button
                    size="sm"
                    variant="danger"
                    icon={<Icon name="trash" />}
                    onClick={() => {
                      setDeleteError(null)
                      setConfirmDelete(template)
                    }}
                  >
                    {t('templates.delete')}
                  </Button>
                ) : null}
                {!canManageTemplates ? <span className="text-[11px] text-faint">{t('templates.readOnlyHint')}</span> : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {qrFor ? <QrDialog template={qrFor} onClose={() => setQrFor(null)} /> : null}
      {libraryOpen ? (
        <TemplateLibraryModal
          onClose={() => setLibraryOpen(false)}
          onInstalled={async () => {
            await refresh()
          }}
        />
      ) : null}
      {importOpen ? (
        <CsvImportModal
          onClose={() => setImportOpen(false)}
          onImported={async () => {
            await refresh()
            setImportOpen(false)
          }}
        />
      ) : null}

      <Modal
        open={confirmDelete !== null}
        onClose={() => {
          setConfirmDelete(null)
          setDeleteError(null)
        }}
        title={t('templates.deleteTitle')}
        description={confirmDelete ? t('templates.deleteDescription', { name: confirmDelete.name }) : undefined}
        size="sm"
        footer={
          <>
            <Button
              onClick={() => {
                setConfirmDelete(null)
                setDeleteError(null)
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={remove.isPending}
              onClick={() => confirmDelete && remove.mutate(confirmDelete.id)}
            >
              Delete
            </Button>
          </>
        }
      >
        {deleteError ? (
          <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-200">
            {deleteError}
          </p>
        ) : (
          <p className="text-sm text-muted">
            Inspections already created from this template keep their own copy, but this checklist cannot be restored.
          </p>
        )}
      </Modal>
    </Card>
  )
}

/* ------------------------------------------------------------------ *
 * Compliance template library & CSV importer modals
 * ------------------------------------------------------------------ */

interface LibraryEntry {
  slug: string
  name: string
  standard: string
  category: string
  description: string
  sectionCount: number
  itemCount: number
  criticalCount: number
  sections: { title: string; itemCount: number }[]
}

function TemplateLibraryModal({
  onClose,
  onInstalled,
}: {
  onClose: () => void
  onInstalled: () => Promise<void>
}) {
  const { t } = useI18n()
  const toast = useToast()
  const [query, setQuery] = useState('')

  const catalog = useQuery({
    queryKey: ['templates', 'library'],
    queryFn: () => api.get<{ templates: LibraryEntry[] }>('/api/templates/library'),
  })

  const install = useMutation({
    mutationFn: (slug: string) => api.post<{ id: string; name: string }>(`/api/templates/library/${slug}/install`),
    onSuccess: async (result) => {
      await onInstalled()
      toast.push(t('templates.library.installed', { name: result.name }), 'success')
    },
    onError: (error: unknown) => {
      toast.push(error instanceof ApiError ? error.message : t('templates.library.installError'), 'error')
    },
  })

  const entries = useMemo(() => {
    const rows = catalog.data?.templates ?? []
    const needle = query.trim().toLowerCase()
    if (!needle) return rows
    return rows.filter((entry) =>
      [entry.name, entry.standard, entry.category, entry.description].some((value) =>
        value.toLowerCase().includes(needle),
      ),
    )
  }, [catalog.data?.templates, query])

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('templates.library.title')}
      description={t('templates.library.description')}
      footer={
        <Button variant="ghost" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      <div className="space-y-4">
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('templates.searchPlaceholder')}
        />
        {catalog.isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-20" />
            ))}
          </div>
        ) : (
          <ul className="max-h-[60vh] divide-y divide-edge overflow-y-auto rounded-xl border border-edge">
            {entries.map((entry) => (
              <li key={entry.slug} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold text-ink">{entry.name}</span>
                    <Badge className="border-brand/30 bg-brand/10 text-brand">{entry.standard}</Badge>
                    <Badge>{entry.category}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted">{entry.description}</p>
                  <p className="mt-1.5 text-[11px] text-faint">
                    {entry.sectionCount} sections · {entry.itemCount} {t('templates.col.questions').toLowerCase()} ·{' '}
                    {entry.criticalCount} {t('templates.col.critical').toLowerCase()}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  loading={install.isPending && install.variables === entry.slug}
                  onClick={() => install.mutate(entry.slug)}
                >
                  {t('templates.library.install')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  )
}

const SAMPLE_TEMPLATE_CSV = [
  'section,prompt,type,required,critical,weight,guidance,options,pass_options',
  'Housekeeping,"Walkways and emergency exits are clear and unobstructed",yesno,true,true,3,"Zero-tolerance check",,',
  'Equipment,"Fire extinguisher pressure gauge is in the green zone",yesno,true,true,4,,,',
  'Equipment,"Rack damage classification",choice,true,true,3,,"Green|Amber|Red","Green"',
  'Sign-off,"Inspector signature",signature,true,false,0,,,',
].join('\n')

function CsvImportModal({
  onClose,
  onImported,
}: {
  onClose: () => void
  onImported: () => Promise<void>
}) {
  const { t } = useI18n()
  const toast = useToast()
  const [name, setName] = useState('')
  const [category, setCategory] = useState('')
  const [csv, setCsv] = useState('')
  const [error, setError] = useState<string | null>(null)

  const importMutation = useMutation({
    mutationFn: () =>
      api.post<{ id: string; name: string; itemCount: number }>('/api/templates/import/csv', {
        name: name.trim(),
        category: category.trim() || null,
        csv,
      }),
    onSuccess: async (result) => {
      toast.push(t('templates.import.imported', { name: result.name, count: result.itemCount }), 'success')
      await onImported()
    },
    onError: (caught: unknown) => {
      const message = caught instanceof ApiError ? caught.message : t('templates.import.error')
      setError(message)
      toast.push(message, 'error')
    },
  })

  const downloadSample = () => {
    const blob = new Blob([SAMPLE_TEMPLATE_CSV], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'fieldward-template-sample.csv'
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('templates.import.title')}
      description={t('templates.import.description')}
      footer={
        <>
          <Button variant="ghost" onClick={downloadSample}>
            {t('templates.import.sample')}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            loading={importMutation.isPending}
            disabled={name.trim().length < 3 || csv.trim().length < 5}
            onClick={() => {
              setError(null)
              importMutation.mutate()
            }}
          >
            {t('templates.import.submit')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('templates.editor.name')} required>
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('templates.editor.namePlaceholder')}
            />
          </Field>
          <Field label={t('templates.editor.category')}>
            <Input
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              placeholder={t('templates.editor.categoryPlaceholder')}
            />
          </Field>
        </div>

        <Field label={t('templates.import.fileLabel')}>
          <input
            type="file"
            accept=".csv,text/csv,text/plain"
            className="block w-full rounded-xl border border-edge bg-raised px-3 py-2 text-xs text-muted file:me-3 file:rounded-lg file:border-0 file:bg-overlay file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-ink"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (!file) return
              if (!name.trim()) setName(file.name.replace(/\.csv$/i, '').replace(/[_-]+/g, ' '))
              void file.text().then((text) => setCsv(text))
            }}
          />
        </Field>

        <Field label={t('templates.import.pasteLabel')} hint={t('templates.import.pasteHint')} required>
          <Textarea
            rows={7}
            value={csv}
            onChange={(event) => setCsv(event.target.value)}
            placeholder={SAMPLE_TEMPLATE_CSV}
            className="font-mono text-xs"
          />
        </Field>

        {error ? (
          <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-200">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  )
}

/* ------------------------------------------------------------------ *
 * Page
 * ------------------------------------------------------------------ */

export default function TemplatesPage() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const { id } = useParams<{ id: string }>()
  const { canManageTemplates } = useSession()

  // The route is mounted at /templates and /templates/:id; "new" creates a draft.
  const editorOpen = id !== undefined
  const editorId = !editorOpen || id === 'new' ? null : id

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('templates.title')}
        subtitle={t('templates.subtitle')}
        action={
          editorOpen ? (
            <Button onClick={() => navigate('/templates')}>{t('templates.backToList')}</Button>
          ) : null
        }
      />

      {editorOpen ? (
        canManageTemplates ? (
          <TemplateEditor key={editorId ?? 'new'} templateId={editorId} onClose={() => navigate('/templates')} />
        ) : (
          <Card>
            <CardHeader title={t('templates.restricted.title')} subtitle={t('templates.restricted.subtitle')} />
            <EmptyState
              title={t('templates.restricted.title2')}
              description={t('templates.restricted.body')}
              action={<Button onClick={() => navigate('/templates')}>{t('templates.backToList')}</Button>}
            />
          </Card>
        )
      ) : null}

      <TemplateList />
    </div>
  )
}
