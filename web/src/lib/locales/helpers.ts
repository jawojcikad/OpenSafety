import type { PluralForms } from './types'

/**
 * Identity helper that gives plural entries a readable inline shape.
 *
 * Without it every plural would need a redundant `{ one: …, other: … } as const`
 * cast to survive the literal-type inference that makes missing keys a compile
 * error.
 */
export const plural = <T extends PluralForms>(forms: T): T => forms
