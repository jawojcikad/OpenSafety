import { forwardRef } from 'react'
import type { AnswerValue, SnapshotItem } from '../lib/types'
import { judgeItem, type AnswerDraft } from '../lib/checklist'
import { formatDateTime } from '../lib/format'
import { PhotoUploader } from './photos'
import { useI18n } from '../lib/i18n'
import { cn } from './ui'

/* ------------------------------------------------------------------ *
 * Atomic choice controls — big targets, clear state
 * ------------------------------------------------------------------ */

function OptionButton({
  active,
  tone,
  onClick,
  children,
  disabled,
  wide,
}: {
  active: boolean
  tone: 'pass' | 'fail' | 'neutral'
  onClick: () => void
  children: React.ReactNode
  disabled?: boolean
  wide?: boolean
}) {
  const tones = {
    pass: 'border-emerald-500 bg-emerald-500/15 text-emerald-200',
    fail: 'border-rose-500 bg-rose-500/15 text-rose-200',
    neutral: 'border-edge bg-raised text-ink',
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 px-4 text-sm font-medium transition-all',
        'disabled:pointer-events-none disabled:opacity-40',
        active ? tones[tone] : 'border-edge bg-raised text-muted hover:border-overlay hover:text-ink',
        wide && 'w-full',
      )}
    >
      {children}
    </button>
  )
}

const Star = ({ filled }: { filled: boolean }) => (
  <svg viewBox="0 0 24 24" className="size-6" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6">
    <path d="m12 3 2.7 5.6 6.3.9-4.5 4.3 1 6.2L12 17l-5.5 3 1-6.2L3 9.5l6.3-.9L12 3Z" strokeLinejoin="round" />
  </svg>
)

/* ------------------------------------------------------------------ *
 * Question
 * ------------------------------------------------------------------ */

export interface QuestionProps {
  item: SnapshotItem
  draft: AnswerDraft | undefined
  onChange: (patch: Partial<AnswerDraft>) => void
  onToggleNote: () => void
  showNote: boolean
  disabled?: boolean
  inspectorName?: string
}

export const Question = forwardRef<HTMLDivElement, QuestionProps>(function Question(
  { item, draft, onChange, onToggleNote, showNote, disabled, inspectorName = '' },
  ref,
) {
  const { t } = useI18n()
  const value = draft?.value ?? null
  const na = draft?.na ?? false

  const setValue = (next: AnswerValue) => {
    onChange({ value: next, compliant: judgeItem(item, next, false), na: false })
  }

  const toggleNa = () => {
    const nextNa = !na
    onChange({ na: nextNa, value: nextNa ? null : value, compliant: nextNa ? null : judgeItem(item, value, false) })
  }

  const rateLabel = (score: number): string => {
    const labels = [
      t('question.rating.unacceptable'),
      t('question.rating.poor'),
      t('question.rating.fair'),
      t('question.rating.good'),
      t('question.rating.excellent'),
    ]
    return labels[score - 1] ?? String(score)
  }

  return (
    <div ref={ref} id={`q-${item.id}`} className="scroll-mt-32">
      {/* Prompt */}
      <div className="mb-3">
        <div className="flex flex-wrap items-center gap-2">
          {item.critical ? (
            <span className="rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-rose-300 uppercase">
              Critical
            </span>
          ) : null}
          {item.weight > 1 ? (
            <span className="rounded-md bg-overlay px-1.5 py-0.5 text-[10px] text-muted">{t('question.weight', { count: item.weight })}</span>
          ) : null}
          {item.required ? (
            <span className="text-[10px] text-faint">{t('question.required')}</span>
          ) : (
            <span className="text-[10px] text-faint">{t('question.optional')}</span>
          )}
        </div>
        <p className="mt-1.5 text-[15px] leading-snug font-medium text-ink">{item.prompt}</p>
        {item.guidance ? <p className="mt-1 text-xs leading-relaxed text-muted">{item.guidance}</p> : null}
      </div>

      {/* Controls */}
      <div className={cn('space-y-2', na && 'pointer-events-none opacity-40')}>
        {item.type === 'yesno' ? (
          <div className="grid grid-cols-2 gap-2">
            <OptionButton
              active={!na && value === true}
              tone="pass"
              disabled={disabled}
              onClick={() => setValue(true)}
            >
              <span className="text-base font-semibold">{t('question.yes')}</span>
              <span className="text-[11px] opacity-70">{t('question.pass')}</span>
            </OptionButton>
            <OptionButton
              active={!na && value === false}
              tone="fail"
              disabled={disabled}
              onClick={() => setValue(false)}
            >
              <span className="text-base font-semibold">{t('question.no')}</span>
              <span className="text-[11px] opacity-70">{t('question.fail')}</span>
            </OptionButton>
          </div>
        ) : null}

        {item.type === 'rating' ? (
          <div>
            <div className="grid grid-cols-5 gap-1.5">
              {[1, 2, 3, 4, 5].map((score) => {
                const active = value === score
                const good = score >= (item.minPass ?? 4)
                return (
                  <button
                    key={score}
                    type="button"
                    disabled={disabled}
                    onClick={() => setValue(score)}
                    aria-pressed={active}
                    className={cn(
                      'flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl border-2 transition-all',
                      active
                        ? good
                          ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200'
                          : 'border-rose-500 bg-rose-500/15 text-rose-200'
                        : 'border-edge bg-raised text-muted hover:border-overlay hover:text-ink',
                    )}
                  >
                    <Star filled={active} />
                    <span className="text-[9px] leading-none">{rateLabel(score)}</span>
                  </button>
                )
              })}
            </div>
            <p className="mt-1.5 text-[11px] text-faint">
              {t('question.compliantFrom', { threshold: item.minPass ?? 4 })}
            </p>
          </div>
        ) : null}

        {item.type === 'choice' ? (
          <div className="grid gap-2 sm:grid-cols-2">
            {(item.options ?? []).map((option) => {
              const passOptions = item.passOptions ?? []
              const good = passOptions.includes(option)
              const active = value === option
              return (
                <OptionButton
                  key={option}
                  wide
                  active={active}
                  tone={active ? (good ? 'pass' : 'fail') : 'neutral'}
                  disabled={disabled}
                  onClick={() => setValue(option)}
                >
                  {option}
                </OptionButton>
              )
            })}
          </div>
        ) : null}

        {item.type === 'number' ? (
          <div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                inputMode="decimal"
                disabled={disabled}
                value={typeof value === 'number' ? value : ''}
                onChange={(event) => setValue(event.target.value === '' ? null : Number(event.target.value))}
                className="h-12 w-40 rounded-xl border border-edge bg-raised px-3 text-lg text-ink focus:border-brand focus:outline-none"
                aria-label={item.prompt}
              />
              {item.maxValue != null ? (
                <span className="text-xs text-muted">
                  {t('question.max', { count: item.maxValue })}{' '}
                  <span className="text-faint">{t('question.failAbove')}</span>
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        {item.type === 'text' ? (
          <textarea
            rows={3}
            disabled={disabled}
            value={typeof value === 'string' ? value : ''}
            onChange={(event) => setValue(event.target.value)}
            placeholder={t('question.textPlaceholder')}
            className="w-full resize-y rounded-xl border border-edge bg-raised px-3 py-2.5 text-sm text-ink placeholder:text-faint focus:border-brand focus:outline-none"
          />
        ) : null}

        {item.type === 'date' ? (
          <input
            type="date"
            disabled={disabled}
            value={typeof value === 'string' ? value.slice(0, 10) : ''}
            onChange={(event) => setValue(event.target.value || null)}
            className="h-12 w-52 rounded-xl border border-edge bg-raised px-3 text-sm text-ink focus:border-brand focus:outline-none"
          />
        ) : null}

        {item.type === 'photo' ? (
          <PhotoUploader
            photoIds={draft?.photoIds ?? []}
            entity="answer"
            onChange={(photoIds) => onChange({ photoIds })}
          />
        ) : null}

        {item.type === 'signature' ? (
          <div className="rounded-xl border border-edge bg-raised p-3">
            <input
              type="text"
              disabled={disabled}
              value={typeof value === 'string' ? value : inspectorName}
              onChange={(event) => setValue(event.target.value)}
              placeholder={t('question.signPlaceholder')}
              className="h-11 w-full rounded-lg border border-edge bg-surface px-3 text-base italic text-ink focus:border-brand focus:outline-none"
              aria-label={t('question.signatureAria')}
            />
            <p className="mt-1.5 text-[11px] text-faint">
              {t('question.typedSignature', { when: formatDateTime(new Date()) })}
            </p>
          </div>
        ) : null}
      </div>

      {/* Manual compliance override for descriptive / signature questions */}
      {item.type !== 'yesno' && item.type !== 'choice' && !na ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-faint">{t('question.markAs')}</span>
          <OptionButton
            active={draft?.compliant === true}
            tone="pass"
            disabled={disabled}
            onClick={() => onChange({ compliant: draft?.compliant === true ? null : true })}
          >
            <span className="text-xs">{t('question.compliant')}</span>
          </OptionButton>
          <OptionButton
            active={draft?.compliant === false}
            tone="fail"
            disabled={disabled}
            onClick={() => onChange({ compliant: draft?.compliant === false ? null : false })}
          >
            <span className="text-xs">{t('question.notCompliant')}</span>
          </OptionButton>
        </div>
      ) : null}

      {/* Footer: N/A + note */}
      <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-edge pt-3">
        {item.allowNa ? (
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={na}
              disabled={disabled}
              onChange={toggleNa}
              className="size-4 cursor-pointer accent-brand"
            />
            {t('question.notApplicable')}
          </label>
        ) : null}

        <button
          type="button"
          onClick={onToggleNote}
          className="text-xs text-brand hover:underline"
        >
          {t(showNote ? 'question.hideNote' : 'question.addNote')}
          {draft?.note ? ' •' : ''}
        </button>

        {draft?.note && !showNote ? (
          <span className="truncate text-[11px] text-faint">“{draft.note}”</span>
        ) : null}
      </div>

      {showNote ? (
        <textarea
          rows={2}
          value={draft?.note ?? ''}
          disabled={disabled}
          onChange={(event) => onChange({ note: event.target.value })}
          placeholder={t('question.notePlaceholder')}
          className="mt-2 w-full resize-y rounded-xl border border-edge bg-surface px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-brand focus:outline-none"
        />
      ) : null}
    </div>
  )
})
