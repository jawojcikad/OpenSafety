/**
 * Shared message shapes for the client dictionaries.
 *
 * Kept in their own module so the locale files never have to import the
 * React engine in `lib/i18n.tsx` (which would create a cycle).
 */

/**
 * A message with more than one grammatical form.
 *
 * `one` is required because every supported language has a singular. The other
 * categories are optional on purpose: English and German only need `other`,
 * Polish needs `one`/`few`/`many` (its `other` applies only to fractions), and
 * Arabic supplies all six. When `Intl.PluralRules` picks a category a dictionary
 * did not write, `selectPluralForm` walks a fallback chain rather than rendering
 * `undefined`.
 *
 * The fields are `readonly` because the English dictionary is declared `as const`
 * — without that, every plural entry in `en` would be readonly and would no
 * longer structurally match this interface.
 */
export interface PluralForms {
  readonly one: string
  readonly other?: string
  readonly zero?: string
  readonly two?: string
  readonly few?: string
  readonly many?: string
}

/** A dictionary entry is either plain text or a set of plural forms. */
export type Message = string | PluralForms

/**
 * The shape every non-English dictionary must satisfy, derived from the
 * English dictionary so that a missing key is a compile error rather than a
 * silent fall-through at runtime.
 */
export type DictionaryOf<Source> = {
  [K in keyof Source]: Source[K] extends PluralForms ? PluralForms : string
}

export const isPlural = (message: Message): message is PluralForms =>
  typeof message === 'object' && message !== null
