import { useEffect, useRef, useState } from 'react'
import { LOCALE_NAMES, SUPPORTED_LOCALES, useI18n, type Locale } from '../lib/i18n'
import { cn } from './ui'

/**
 * Language picker.
 *
 * Presented as a compact dropdown that works in the shell's sidebar, its mobile
 * user menu and on the login screen. The chosen locale is persisted by
 * `LocaleProvider` and immediately updates `<html lang>`/`<html dir>`, so
 * Arabic flips the whole layout to RTL on the next paint.
 *
 * Every language is listed under its own endonym ("Polski", "العربية"), never
 * under its English name — a user looking for Polish scans for "Polski".
 */

const Globe = ({ className }: { className?: string }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3c2.5 2.7 2.5 15.3 0 18M12 3c-2.5 2.7-2.5 15.3 0 18" />
  </svg>
)

export function LanguageSwitcher({
  compact = false,
  className,
}: {
  /** Renders the trigger as an icon-only button for the mobile top bar. */
  compact?: boolean
  className?: string
}) {
  const { locale, setLocale, t, isExplicit } = useI18n()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  // A click anywhere else, or Escape, dismisses the list.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const choose = (next: Locale) => {
    setLocale(next)
    setOpen(false)
  }

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t('shell.languageLabel')}
        title={t('shell.languageLabel')}
        className={cn(
          'flex items-center gap-2 rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink',
          compact ? 'p-2' : 'w-full px-2 py-1.5 text-xs',
        )}
      >
        <Globe className="size-4 shrink-0" />
        {!compact ? (
          <span className="min-w-0 flex-1 truncate text-start">{LOCALE_NAMES[locale]}</span>
        ) : null}
      </button>

      {open ? (
        <div
          role="listbox"
          aria-label={t('language.title')}
          // Anchored to the end edge so the menu stays inside the viewport in
          // both LTR and RTL without a direction-specific class.
          className="absolute bottom-full z-50 mb-1 w-48 rounded-xl border border-edge bg-overlay p-1 shadow-xl end-0"
        >
          <p className="px-2.5 py-1.5 text-[10px] font-medium tracking-wider text-faint uppercase">
            {t('language.title')}
          </p>
          {SUPPORTED_LOCALES.map((option) => {
            const active = option === locale
            return (
              <button
                key={option}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => choose(option)}
                className={cn(
                  'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm transition-colors',
                  active ? 'bg-brand/15 text-brand' : 'text-muted hover:bg-raised hover:text-ink',
                )}
              >
                {/* `ms-auto` keeps the tick on the right in LTR and the left in RTL. */}
                {active ? <span className="ms-auto text-xs" aria-hidden="true">✓</span> : null}
                <span className={cn('truncate', active && 'ms-auto')}>{LOCALE_NAMES[option]}</span>
              </button>
            )
          })}
          {isExplicit ? null : (
            <p className="border-t border-edge px-2.5 pt-2 pb-1 text-[10px] leading-tight text-faint">
              {t('language.description')}
            </p>
          )}
        </div>
      ) : null}
    </div>
  )
}
