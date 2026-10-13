/**
 * Translation-key audit.
 *
 * The dictionaries are typed `DictionaryOf<typeof en>`, so the *locales*
 * provably agree with each other — TypeScript rejects a missing or extra key.
 * What TypeScript cannot see is the other direction: a `t('some.key')` call in a
 * component that no dictionary ever defines. That failure is silent at compile
 * time and only shows up as a raw key leaking into the UI.
 *
 * This script closes that gap. It walks every source file under `src/`, pulls
 * out every statically-addressable `t(...)` call, and checks each key against
 * all five dictionaries. It also cross-checks the reverse direction (keys no
 * page uses) so dead strings get noticed instead of accumulating.
 *
 *   bun run i18n:audit
 *
 * Exit code 1 if any referenced key is missing from any locale.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { en } from '../src/lib/locales/en'
import { pl } from '../src/lib/locales/pl'
import { de } from '../src/lib/locales/de'
import { es } from '../src/lib/locales/es'
import { ar } from '../src/lib/locales/ar'

const DICTIONARIES = { en, pl, de, es, ar } as const
const LOCALES = Object.keys(DICTIONARIES) as Array<keyof typeof DICTIONARIES>

const SRC = new URL('../src/', import.meta.url).pathname

/** Files worth scanning: everything that could render a string. */
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      sourceFiles(full, out)
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(full)
    }
  }
  return out
}

const files = sourceFiles(SRC)

/**
 * Statically addressable `t()` calls: `t('a.b')` and `t("a.b")`.
 *
 * Template literals and variables are deliberately not matched — they are
 * built at runtime and are the author's responsibility to keep in step. The
 * dynamic sites in this app are the enum label maps, and those are checked
 * separately below.
 */
const LITERAL_CALL = /\bt\(\s*['"]([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+)['"]/g

const referenced = new Map<string, Set<string>>() // key -> files

for (const file of files) {
  const text = readFileSync(file, 'utf8')
  // Strip line comments so `// t('example.key')` in prose is not counted.
  const code = text.replace(/\/\/[^\n]*/g, '')
  for (const match of code.matchAll(LITERAL_CALL)) {
    const key = match[1]
    if (!referenced.has(key)) referenced.set(key, new Set())
    referenced.get(key)!.add(relative(SRC, file))
  }
}

/* ------------------------------------------------------------------ *
 * Dynamic key sites.
 *
 * Enum labels are not passed as `t('enum.severity.high')` — they are held in
 * `*_KEY` maps (`format.ts`, `platform.tsx`, `security.tsx`) and resolved at
 * render time via `t(SEVERITY_KEY[v])`. A literal-call scan cannot see those,
 * so a missing enum key would be a silent runtime fall-through to the raw
 * enum value ("high" showing through untranslated).
 *
 * So the maps are parsed directly: every string literal inside a `*_KEY` map
 * declaration is treated as a referenced key and checked like any other.
 * ------------------------------------------------------------------ */

/**
 * `const SEVERITY_KEY: Record<...> = { … }` through its closing brace.
 *
 * The `export` is optional: `DELIVERY_KEY` (security.tsx) and `JOB_STATUS_KEY`
 * (platform.tsx) are module-local, and a missing-enum-key in a local map would
 * be just as invisible as one in an exported map.
 */
const KEY_MAP = /(?:export\s+)?const (\w*_KEY)\s*:[^=]*=\s*\{([\s\S]*?)\n\}/g

/** `admin: 'enum.role.admin',` — the value is the dictionary key. */
const KEY_MAP_ENTRY = /:\s*['"]([A-Za-z0-9_.]+)['"]/g

const keySet = (dict: Record<string, unknown>) => new Set(Object.keys(dict))

const keyMapReport: Array<{ name: string; count: number; keys: string[] }> = []

for (const file of files) {
  const text = readFileSync(file, 'utf8').replace(/\/\/[^\n]*/g, '')
  for (const map of text.matchAll(KEY_MAP)) {
    const name = map[1]
    const keys = [...map[2].matchAll(KEY_MAP_ENTRY)].map((m) => m[1])
    if (keys.length > 0) keyMapReport.push({ name, count: keys.length, keys })
    for (const key of keys) {
      if (!referenced.has(key)) referenced.set(key, new Set())
      referenced.get(key)!.add(`${relative(SRC, file)}:${name}`)
    }
  }
}

const result: string[] = []
let failures = 0

result.push(`Translation-key audit`)
result.push(`  files scanned : ${files.length}`)
result.push(`  keys defined  : ${Object.keys(en).length} (en)`)
result.push(`  t() calls     : ${referenced.size} distinct literal keys`)
result.push('')

/* 1. Every referenced key must exist in every locale. */
const missingByLocale = new Map<string, string[]>()
for (const locale of LOCALES) {
  const keys = keySet(DICTIONARIES[locale])
  const missing: string[] = []
  for (const key of referenced.keys()) {
    if (!keys.has(key)) missing.push(key)
  }
  missingByLocale.set(locale, missing)
}

for (const locale of LOCALES) {
  const missing = missingByLocale.get(locale)!
  if (missing.length === 0) {
    result.push(`  ok  ${locale} — all ${referenced.size} referenced keys present`)
  } else {
    failures++
    result.push(`  FAIL ${locale} — ${missing.length} missing:`)
    for (const key of missing.slice(0, 20)) {
      const where = [...referenced.get(key)!]
      result.push(`         ${key}  ← ${where.join(', ')}`)
    }
    if (missing.length > 20) result.push(`         …and ${missing.length - 20} more`)
  }
}

/* 2. The dictionaries must all carry an identical key set. */
result.push('')
const enKeys = keySet(en)
for (const locale of LOCALES) {
  if (locale === 'en') continue
  const keys = keySet(DICTIONARIES[locale])
  const absent = [...enKeys].filter((k) => !keys.has(k))
  const extra = [...keys].filter((k) => !enKeys.has(k))
  if (absent.length === 0 && extra.length === 0) {
    result.push(`  ok  ${locale} ≡ en — ${enKeys.size} keys, no drift`)
  } else {
    failures++
    result.push(`  FAIL ${locale} ≡ en — ${absent.length} absent, ${extra.length} unknown`)
    for (const k of absent.slice(0, 10)) result.push(`         absent: ${k}`)
    for (const k of extra.slice(0, 10)) result.push(`         unknown: ${k}`)
  }
}

/* 3. Sanity on the values themselves — untranslated leftovers and empty strings. */
result.push('')
const isAsciiWord = (v: string) => /^[a-zA-Z0-9 ,.'!?&()/-]+$/.test(v)

function flatten(value: unknown, prefix: string, into: Map<string, unknown>): void {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      flatten(v, prefix ? `${prefix}.${k}` : k, into)
    }
  } else {
    into.set(prefix, value)
  }
}

const LEAF_KEYS: string[] = []
{
  const flat = new Map<string, unknown>()
  flatten(en, '', flat)
  for (const [k, v] of flat) {
    if (typeof v === 'string' || (v && typeof v === 'object')) LEAF_KEYS.push(k)
  }
}

for (const locale of LOCALES) {
  if (locale === 'en') continue
  const flat = new Map<string, unknown>()
  flatten(DICTIONARIES[locale], '', flat)

  const empty: string[] = []
  const untranslated: string[] = []
  for (const key of LEAF_KEYS) {
    const value = flat.get(key)
    if (value === undefined) continue
    if (typeof value === 'string' && value.trim() === '') empty.push(key)
    if (typeof value === 'string' && value === key) untranslated.push(key)
  }

  if (empty.length === 0 && untranslated.length === 0) {
    result.push(`  ok  ${locale} — no empty or placeholder values`)
  } else {
    failures++
    result.push(`  FAIL ${locale} — ${empty.length} empty, ${untranslated.length} identical-to-key`)
    for (const k of empty.slice(0, 10)) result.push(`         empty: ${k}`)
    for (const k of untranslated.slice(0, 10)) result.push(`         placeholder: ${k}`)
  }
}

/* 4. Report the dynamic key maps, now that their keys are verified above. */
result.push('')
result.push(`  Dynamic key maps (${keyMapReport.length} — keys verified above, not hand-waved):`)
for (const map of keyMapReport) {
  result.push(`      ${map.name.padEnd(22)} ${String(map.count).padStart(3)} enum keys`)
}

/* 5. Dead keys — defined but never referenced by a literal call. */
const dead = [...enKeys].filter((k) => !referenced.has(k))
result.push('')
result.push(`  Unreferenced keys: ${dead.length} of ${enKeys.size}`)
if (dead.length > 0) {
  const shown = dead.slice(0, 12)
  for (const k of shown) result.push(`      ${k}`)
  if (dead.length > shown.length) result.push(`      …and ${dead.length - shown.length} more`)
}

result.push('')
if (failures === 0) {
  result.push(`PASS — ${LOCALES.length} locales × ${Object.keys(en).length} keys, ${referenced.size} call sites verified.`)
} else {
  result.push(`FAIL — ${failures} check group(s) failed.`)
}

console.log(result.join('\n'))
process.exit(failures === 0 ? 0 : 1)