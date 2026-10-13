/**
 * Locale registry for the documentation site.
 *
 * Endonyms are deliberately *not* translated — each language is named in its
 * own script, which is what lets a reader who cannot read the current page
 * still find their own language.
 *
 * `file` is the emitted filename. `index.html` is English so the directory
 * still serves as a valid static site root.
 */

export const LOCALES = ['en', 'pl', 'de', 'es', 'ar'] as const
export type Locale = (typeof LOCALES)[number]

export const RTL_LOCALES: readonly Locale[] = ['ar']

export interface LocaleInfo {
  /** BCP-47 tag for `<html lang>` and `Intl`. */
  tag: string
  /** Name of the language, written in that language. */
  endonym: string
  /** Emitted filename inside `docs/`. */
  file: string
  /** Text direction. */
  dir: 'ltr' | 'rtl'
}

export const LOCALE_INFO: Record<Locale, LocaleInfo> = {
  en: { tag: 'en', endonym: 'English', file: 'index.html', dir: 'ltr' },
  pl: { tag: 'pl', endonym: 'Polski', file: 'pl.html', dir: 'ltr' },
  de: { tag: 'de', endonym: 'Deutsch', file: 'de.html', dir: 'ltr' },
  es: { tag: 'es', endonym: 'Español', file: 'es.html', dir: 'ltr' },
  ar: { tag: 'ar', endonym: 'العربية', file: 'ar.html', dir: 'rtl' },
}

export const isRtl = (locale: Locale): boolean => RTL_LOCALES.includes(locale)