/**
 * Build the operations guide.
 *
 * Emits one self-contained HTML file per locale from the typed content
 * modules. Nothing is fetched at build time and nothing is bundled: the CSS
 * and the scroll-spy are read from `src/` and inlined, so each emitted page
 * opens straight from disk with no server and no sibling asset to lose.
 *
 *   bun run build          # regenerate every locale
 *   bun run build -- pl    # regenerate one locale
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { en, type LocaleDoc } from './content/en'
import { pl } from './content/pl'
import { de } from './content/de'
import { es } from './content/es'
import { ar } from './content/ar'
import { LOCALES, LOCALE_INFO, type Locale } from './content/registry'
import { renderPage } from './render'

const HERE = import.meta.dir
const OUT = join(HERE, '..')

/**
 * Typed as `LocaleDoc`, not `typeof en`.
 *
 * `en` is `as const`, so `typeof en` pins every string to its English literal —
 * assigning `pl` to it would demand Polish text equal the English source. The
 * widened `LocaleDoc` is the type all five documents actually share.
 */
const DOCUMENTS: Record<Locale, LocaleDoc> = { en, pl, de, es, ar }

const css = readFileSync(join(HERE, 'styles.css'), 'utf8')
const js = readFileSync(join(HERE, 'spy.js'), 'utf8')

const requested = process.argv.slice(2).filter((a) => !a.startsWith('-')) as Locale[]
const targets = requested.length
  ? LOCALES.filter((l) => requested.includes(l))
  : [...LOCALES]

if (requested.length && targets.length !== requested.length) {
  const unknown = requested.filter((r) => !LOCALES.includes(r))
  console.error(`Unknown locale(s): ${unknown.join(', ')}. Expected one of: ${LOCALES.join(', ')}`)
  process.exit(1)
}

let total = 0

for (const locale of targets) {
  const doc = DOCUMENTS[locale]
  const html = renderPage(doc, locale, { css, js })
  const file = join(OUT, LOCALE_INFO[locale].file)
  writeFileSync(file, html, 'utf8')
  total += Buffer.byteLength(html)
  console.log(`  ${locale}  →  docs/${LOCALE_INFO[locale].file}  (${Buffer.byteLength(html).toLocaleString()} bytes)`)
}

console.log(`\n${targets.length} page(s), ${total.toLocaleString()} bytes total.`)