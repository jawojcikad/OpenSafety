/**
 * Client-side localisation.
 *
 * The API's data is language-neutral, but every string the app *generates* —
 * navigation, headings, button labels, empty states, confirmations, toasts and
 * validation — has to speak the user's language.
 *
 * Dictionaries live in `lib/locales/*.ts` and are imported statically, exactly
 * like the server's own `lib/i18n.ts`, so the two halves always agree on the
 * key set. `en` is the typed source of truth: every other locale is declared as
 * `DictionaryOf<typeof en>`, so a missing or mistyped key is a compile error
 * rather than a silent fall-through at runtime.
 *
 * Locale resolution, highest priority first:
 *   1. an explicit manual choice persisted in `localStorage`
 *   2. the signed-in user's own `locale`
 *   3. the instance `defaultLocale`
 *   4. the browser's languages
 *   5. `en`
 *
 * Note that the server already folds (2) and (3) together when it builds the
 * session (`user.locale || org.locale`), so steps 2–3 usually arrive as one
 * value. An explicit stored preference always wins: a user whose profile says
 * `'en'` stays in English on a Polish browser, which is the point of storing it.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from './api'
import { useSession } from './session'
import { en } from './locales/en'
import { pl } from './locales/pl'
import { de } from './locales/de'
import { es } from './locales/es'
import { ar } from './locales/ar'
import { isPlural, type Message, type PluralForms } from './locales/types'

export { isPlural, type PluralForms, type Message }

/* ------------------------------------------------------------------ *
 * Locales
 * ------------------------------------------------------------------ */

export const SUPPORTED_LOCALES = ['en', 'pl', 'de', 'es', 'ar'] as const
export type Locale = (typeof SUPPORTED_LOCALES)[number]

export const DEFAULT_LOCALE: Locale = 'en'

/** Instance default when neither the user nor the instance names one. */
export const DEFAULT_TIMEZONE = 'Europe/Warsaw'

export const RTL_LOCALES: readonly string[] = ['ar', 'he', 'fa', 'ur']

/** Endonyms — each language is listed in its own script. */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  pl: 'Polski',
  de: 'Deutsch',
  es: 'Español',
  ar: 'العربية',
}

/** Keys that only the English dictionary is allowed to introduce. */
export type MessageKey = keyof typeof en

/**
 * Widened view of `en`, used for runtime fallback lookups.
 *
 * The `as const` dictionary is the compile-time source of truth; at runtime a
 * missing key in another locale must still fall back to English rather than
 * rendering the raw key, so lookups go through this indexable alias.
 */
const ENGLISH: Record<string, Message> = en

const DICTIONARIES: Record<Locale, Record<string, Message>> = { en, pl, de, es, ar }

export const isLocale = (value: unknown): value is Locale =>
  typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value)

/** `'pl-PL'`, `'pl_PL'`, `'PL'` all normalise to `'pl'`; anything else to `null`. */
export function normaliseLocale(value: string | null | undefined): Locale | null {
  if (!value) return null
  const base = value.trim().toLowerCase().split(/[-_]/)[0] ?? ''
  return isLocale(base) ? base : null
}

/** First usable candidate wins; `DEFAULT_LOCALE` when none match. */
export function resolveLocale(candidates: (string | null | undefined)[]): Locale {
  for (const candidate of candidates) {
    const normalised = normaliseLocale(candidate)
    if (normalised) return normalised
  }
  return DEFAULT_LOCALE
}

export const directionOf = (locale: string): 'rtl' | 'ltr' =>
  RTL_LOCALES.includes(locale.toLowerCase().split(/[-_]/)[0] ?? '') ? 'rtl' : 'ltr'

/** The locale `Intl` should format with — richer than the bare language tag. */
const INTL_LOCALE: Record<Locale, string> = {
  en: 'en-GB',
  pl: 'pl-PL',
  de: 'de-DE',
  es: 'es-ES',
  ar: 'ar',
}

/* ------------------------------------------------------------------ *
 * Active formatting locale
 *
 * `format.ts` and a handful of helpers are plain functions, not components, so
 * they cannot call `useI18n()`. The provider publishes the resolved locale into
 * this module-level slot on every change; those helpers read it synchronously.
 * ------------------------------------------------------------------ */

let activeLocale: Locale = DEFAULT_LOCALE
let activeTimezone: string = DEFAULT_TIMEZONE

export const getActiveLocale = (): Locale => activeLocale
export const getActiveTimezone = (): string => activeTimezone

/** @internal — called by `LocaleProvider` on every locale/timezone change. */
export function setActiveFormatting(locale: Locale, timezone: string): void {
  activeLocale = locale
  activeTimezone = timezone
}

const pluralRules = (locale: Locale): Intl.PluralRules =>
  new Intl.PluralRules(INTL_LOCALE[locale])

/**
 * Picks the grammatical form for `count`.
 *
 * `Intl.PluralRules` is the single mechanism for every locale: English gets
 * one/other, Polish gets one/few/many (so `1 plik`, `2 pliki`, `5 plików`,
 * `22 pliki` all come out right), and Arabic gets all six categories.
 *
 * Not every locale writes every category — Polish's `other` only applies to
 * fractions such as 1,5 — so when the selected category is absent we walk a
 * fallback chain instead of rendering `undefined`.
 */
export function selectPluralForm(message: PluralForms, count: number, locale: Locale): string {
  const category = pluralRules(locale).select(count) as keyof PluralForms
  const fallbacks: (keyof PluralForms)[] = [category, 'other', 'many', 'few', 'two', 'zero', 'one']
  for (const key of fallbacks) {
    const form = message[key]
    if (typeof form === 'string') return form
  }
  return message.one
}

/** `{name}` placeholders are replaced from `params`; unknown ones are left alone. */
export function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  )
}

export type TranslateParams = Record<string, string | number>

/**
 * Resolves `key` against the active locale. When the entry is a set of plural
 * forms, `params.count` selects the grammatical category via `Intl.PluralRules`
 * — which is what makes Polish's `1 plik / 2 pliki / 5 plików` come out right
 * rather than approximating with an English-style two-form rule.
 */
export function translate(key: string, params?: TranslateParams): string {
  const dictionary = DICTIONARIES[activeLocale] ?? DICTIONARIES.en
  const message = dictionary[key] ?? ENGLISH[key]
  if (typeof message === 'undefined') return key
  const template = isPlural(message)
    ? selectPluralForm(message, Number(params?.count ?? 0), activeLocale)
    : message
  return interpolate(template, params)
}

/* ------------------------------------------------------------------ *
 * Persistence
 * ------------------------------------------------------------------ */

const STORAGE_KEY = 'opensafety.locale'

function readStoredLocale(): Locale | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    return normaliseLocale(stored)
  } catch {
    // Private mode or blocked storage — fall through to server/browser.
    return null
  }
}

function writeStoredLocale(locale: Locale): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, locale)
  } catch {
    // Nothing to do: the choice still applies for this session.
  }
}

/** `navigator.languages` first (a user may prefer a second language), then the UI language. */
function browserLocale(): Locale | null {
  if (typeof navigator === 'undefined') return null
  const candidates = navigator.languages?.length ? navigator.languages : [navigator.language]
  for (const candidate of candidates) {
    const normalised = normaliseLocale(candidate)
    if (normalised) return normalised
  }
  return null
}

/* ------------------------------------------------------------------ *
 * Instance default
 * ------------------------------------------------------------------ */

interface CurrentOrgResponse {
  org?: { locale?: string | null }
}

/**
 * The instance default lives on `/api/organizations/current`. `/api/auth/me`
 * already folds it into `user.locale`, so this is a confirmation read that keeps
 * step 3 of the resolution order real rather than assumed. It is skipped while
 * anonymous, and never retries a 401 — a failed refresh must not delay paint.
 */
function useInstanceDefaultLocale(enabled: boolean): Locale | null {
  const [locale, setLocale] = useState<Locale | null>(null)

  useEffect(() => {
    if (!enabled) {
      setLocale(null)
      return
    }
    let cancelled = false
    void api
      .get<CurrentOrgResponse>('/api/organizations/current', { retryOn401: false })
      .then((data) => {
        if (cancelled) return
        setLocale(normaliseLocale(data.org?.locale))
      })
      .catch(() => {
        // Instance default is advisory here; the session value already covers it.
      })
    return () => {
      cancelled = true
    }
  }, [enabled])

  return locale
}

/* ------------------------------------------------------------------ *
 * Provider
 * ------------------------------------------------------------------ */

export type Translate = (key: string, params?: TranslateParams) => string

export interface I18nValue {
  locale: Locale
  dir: 'ltr' | 'rtl'
  timezone: string
  /** True when the active locale came from an explicit, persisted user choice. */
  isExplicit: boolean
  t: Translate
  setLocale: (locale: Locale) => void
  /** Formats with `Intl` under the active locale and instance timezone. */
  intl: {
    locale: string
    timeZone: string
    number: (value: number, options?: Intl.NumberFormatOptions) => string
    date: (value: string | Date, options?: Intl.DateTimeFormatOptions) => string
  }
}

const I18nContext = createContext<I18nValue | null>(null)

export function LocaleProvider({ children }: { children: ReactNode }) {
  const { user, status } = useSession()
  const instanceLocale = useInstanceDefaultLocale(status === 'authenticated')

  // The manual pick, read once at mount and then owned by this component.
  const [explicit, setExplicit] = useState<Locale | null>(() => readStoredLocale())

  const locale = useMemo(
    () => resolveLocale([explicit, user?.locale, instanceLocale, browserLocale()]),
    [explicit, user?.locale, instanceLocale],
  )

  const timezone =
    user?.timezone?.trim() || instanceLocaleTimezone(user) || DEFAULT_TIMEZONE

  // Publish synchronously before children render so `t()` never lags by a frame
  // when the user switches language; update DOM attributes in the effect.
  setActiveFormatting(locale, timezone)

  useEffect(() => {
    const root = document.documentElement
    root.lang = INTL_LOCALE[locale]
    root.dir = directionOf(locale)
  }, [locale, timezone])

  const setLocale = useCallback((next: Locale) => {
    writeStoredLocale(next)
    setExplicit(next)
  }, [])

  const intl = useMemo<I18nValue['intl']>(
    () => ({
      locale: INTL_LOCALE[locale],
      timeZone: timezone,
      number: (value, options) => new Intl.NumberFormat(INTL_LOCALE[locale], options).format(value),
      date: (value, options) => new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone: timezone, ...options }).format(new Date(value)),
    }),
    [locale, timezone],
  )

  const value = useMemo<I18nValue>(
    () => ({
      locale,
      dir: directionOf(locale),
      timezone,
      isExplicit: explicit !== null,
      t: translate,
      setLocale,
      intl,
    }),
    [locale, timezone, explicit, setLocale, intl],
  )

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext)
  if (!value) throw new Error('useI18n must be used inside <LocaleProvider>')
  return value
}

/* ------------------------------------------------------------------ *
 * Helpers for non-component code
 * ------------------------------------------------------------------ */

/** Timezone as a standalone resolver, for code that only has the locale. */
export const DEFAULT_TZ = DEFAULT_TIMEZONE

function instanceLocaleTimezone(user: { timezone?: string | null } | null): string | null {
  // `/api/auth/me` resolves `user.timezone || org.timezone`, so when the user has
  // no preference of their own this is already the instance value.
  const value = user?.timezone?.trim()
  return value && value !== 'UTC' ? value : null
}
