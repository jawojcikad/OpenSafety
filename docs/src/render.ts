/**
 * Page renderer.
 *
 * Turns a `LocaleDoc` plus a `Locale` into one complete, self-contained HTML
 * document. CSS and JS are passed in so this module stays free of filesystem
 * access — `build.ts` reads them and injects them.
 *
 * The renderer is the only place that turns the lightweight inline markup used
 * in the content files (`code`, **strong**, *em*) into HTML, and it escapes
 * everything before it does, so translated content cannot inject markup.
 */

import type { LocaleDoc } from './content/en'
import { LOCALE_INFO, LOCALES, isRtl, type Locale } from './content/registry'

/* ------------------------------------------------------------------ *
 * Escaping and inline markup
 * ------------------------------------------------------------------ */

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

const esc = (value: string): string => value.replace(/[&<>"']/g, (c) => ESCAPES[c]!)

/**
 * Render the inline markup an author may use in a content string.
 *
 * Order matters: code spans are resolved first so that asterisks or
 * backticks *inside* a code span are never treated as emphasis.
 */
function inline(text: string): string {
  let out = esc(text)
  out = out.replace(/`([^`]+)`/g, (_m, body: string) => `<code>${body}</code>`)
  out = out.replace(/\*\*([^*]+)\*\*/g, (_m, body: string) => `<strong>${body}</strong>`)
  out = out.replace(/\*([^*]+)\*/g, (_m, body: string) => `<em>${body}</em>`)
  return out
}

/** Render a `<pre>` block, styling any line beginning with `#` as a comment. */
function codeBlock(lines: readonly string[]): string {
  const body = lines
    .map((line) => {
      const safe = esc(line)
      return /^\s*#/.test(line) ? `<span class="c">${safe}</span>` : safe
    })
    .join('\n')
  return `<pre><code>${body}</code></pre>`
}

/* ------------------------------------------------------------------ *
 * Icons — inline SVG, currentColor, stroke-width 2 (lucide shapes)
 * ------------------------------------------------------------------ */

const ICON_PATHS: Record<string, string> = {
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  arrow: '<path d="m9 18 6-6-6-6"/>',
  alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  check: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20"/>',
  code: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.7 4 3 9 3s9-1.3 9-3V5"/>',
  phone: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/>',
  grid: '<path d="M4 4h16v16H4z"/><path d="M4 9h16M9 9v11"/>',
  activity: '<path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  key: '<path d="M14 8V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-2"/><path d="M18 12v6M15 15h6"/>',
  webhook: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/>',
  server: '<rect x="2" y="3" width="20" height="8" rx="2"/><rect x="2" y="13" width="20" height="8" rx="2"/><path d="M6 7h.01M6 17h.01"/>',
  layers: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
  sliders: '<path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  power: '<path d="M18 6 6 18M6 6l12 12"/>',
  terminal: '<path d="m4 17 6-6-6-6M12 19h8"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
}

const icon = (name: string): string =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON_PATHS[name] ?? ICON_PATHS.info}</svg>`

const ICONS = {
  check: 'check', alert: 'alert', info: 'info', arrow: 'arrow', shield: 'shield',
  code: 'code', database: 'database', phone: 'phone',
  grid: 'grid', activity: 'activity', calendar: 'calendar',
  file: 'file', users: 'users', lock: 'lock', key: 'key',
  webhook: 'webhook', server: 'server', layers: 'layers',
  sliders: 'sliders', power: 'power', globe: 'globe',
}

/* ------------------------------------------------------------------ *
 * Section renderers
 * ------------------------------------------------------------------ */

interface Card {
  title: string
  body: string
}

const cardGrid = (cards: readonly Card[], icons: readonly string[], cols: 2 | 3): string => {
  const items = cards
    .map(
      (c, i) =>
        `<div class="card"><p class="card-title">${icon(icons[i] ?? 'info')}${inline(c.title)}</p><p>${inline(c.body)}</p></div>`,
    )
    .join('')
  return `<div class="grid-${cols}">${items}</div>`
}

const note = (variant: 'note' | 'warn' | 'gold', iconName: string, title: string, body: string): string =>
  `<div class="${variant}"><p class="note-h">${icon(iconName)}${inline(title)}</p><p>${inline(body)}</p></div>`

const secHead = (eyebrow: string, h2: string, noteText: string): string =>
  `<div class="sec-head"><p class="eyebrow">${inline(eyebrow)}</p><h2>${inline(h2)}</h2><p class="sec-note">${inline(noteText)}</p></div>`

/* ------------------------------------------------------------------ *
 * Page assembly
 * ------------------------------------------------------------------ */

export interface Assets {
  css: string
  js: string
}

export function renderPage(doc: LocaleDoc, locale: Locale, assets: Assets): string {
  const info = LOCALE_INFO[locale]
  const dir = isRtl(locale) ? 'rtl' : 'ltr'

  /* ---- sidebar ---- */
  const langLinks = LOCALES.map(
    (l) =>
      `<a class="lang-link" href="${esc(LOCALE_INFO[l].file)}" hreflang="${esc(LOCALE_INFO[l].tag)}" lang="${esc(LOCALE_INFO[l].tag)}"${
        l === locale ? ' aria-current="true"' : ''
      }>${esc(LOCALE_INFO[l].endonym)}</a>`,
  ).join('')

  const navGroups = doc.nav.groups
    .map((g) => {
      const items = g.items
        .map((i) => {
          const lvl = 'level' in i && i.level ? `<span class="lvl">${esc(String(i.level))}</span>` : ''
          return `<a class="nav-link" href="${esc(i.href)}">${inline(i.text)}${lvl}</a>`
        })
        .join('')
      return `<div class="nav-group"><p class="nav-label">${inline(g.label)}</p><div class="nav-scroll">${items}</div></div>`
    })
    .join('')

  /* ---- hero ---- */
  const factIcons = [ICONS.code, ICONS.database, ICONS.phone, ICONS.globe]
  const facts = doc.hero.facts
    .map((f, i) => `<span class="chip">${icon(factIcons[i] ?? 'info')}${inline(f)}</span>`)
    .join('')

  const hero = `
<section id="overview" class="hero">
  <p class="eyebrow">${inline(doc.hero.eyebrow)}</p>
  <h1>${inline(doc.hero.h1)}</h1>
  <p class="hero-lede">${inline(doc.hero.lede)}</p>
  <p class="lede">${inline(doc.hero.lede2)}</p>
  <div class="hero-facts">${facts}</div>
  ${note('note', ICONS.info, doc.hero.noteTitle, doc.hero.noteBody)}
</section>`

  /* ---- levels ---- */
  const hub = doc.levels.items
    .map(
      (it) => `<a class="hub-item" href="#${it.n === '1' ? 'inspector' : it.n === '2' ? 'supervisor' : it.n === '3' ? 'admin' : it.n === '4' ? 'platform' : 'operator'}">
        <span class="hub-num">${esc(it.n)}</span>
        <span><h4>${inline(it.title)}</h4><p>${inline(it.desc)}</p></span>
        <span class="hub-arrow">${icon(ICONS.arrow)}</span>
      </a>`,
    )
    .join('')

  const levels = `<section id="levels">${secHead(doc.levels.eyebrow, doc.levels.h2, doc.levels.note)}<div class="hub">${hub}</div></section>`

  /* ---- inspector ---- */
  const lifecycle = doc.inspector.lifecycle
    .map(
      (i, n) =>
        `<li><span class="pipe-n">${n + 1}</span><h4>${inline(i.h)}</h4><p>${inline(i.p)}</p></li>`,
    )
    .join('')

  const inspector = `<section id="inspector">${secHead(doc.inspector.eyebrow, doc.inspector.h2, doc.inspector.note)}
  ${cardGrid(doc.inspector.cards, [ICONS.check, ICONS.phone], 2)}
  <h3>${inline(doc.inspector.lifecycleTitle)}</h3>
  <ol class="pipe">${lifecycle}</ol>
  ${note('note', ICONS.check, doc.inspector.noteTitle, doc.inspector.noteBody)}
</section>`

  /* ---- supervisor ---- */
  const maxPerm = Math.max(...doc.supervisor.ladder.map((l) => l.n))
  const ladder = doc.supervisor.ladder
    .map((l, i) => {
      const pct = Math.round((l.n / maxPerm) * 100)
      const muted = i === 0 ? ' muted' : ''
      return `<div class="bench"><span class="bench-label">${inline(l.label)}</span><div class="bench-track"><div class="bench-fill${muted}" style="width:${pct}%"></div></div><span class="bench-val">${l.n}</span></div>`
    })
    .join('')

  const supervisor = `<section id="supervisor">${secHead(doc.supervisor.eyebrow, doc.supervisor.h2, doc.supervisor.note)}
  <div class="card"><p class="card-title">${icon(ICONS.check)}${inline(doc.supervisor.verifyTitle)}</p><p>${inline(doc.supervisor.verifyBody)}</p></div>
  <h3>${inline(doc.supervisor.moreTitle)}</h3>
  ${cardGrid(doc.supervisor.cards, [ICONS.grid, ICONS.activity, ICONS.calendar, ICONS.file], 2)}
  <h3>${inline(doc.supervisor.ladderTitle)}</h3>
  <p>${inline(doc.supervisor.ladderNote)}</p>
  <div class="card">${ladder}<p style="font-size:.83rem;color:var(--muted);margin-block-start:12px">${inline(doc.supervisor.ladderFootnote)}</p></div>
</section>`

  /* ---- admin ---- */
  const admin = `<section id="admin">${secHead(doc.admin.eyebrow, doc.admin.h2, doc.admin.note)}
  ${cardGrid(doc.admin.cards, [ICONS.users, ICONS.lock, ICONS.shield, ICONS.key, ICONS.webhook, ICONS.file], 2)}
  ${note('gold', ICONS.alert, doc.admin.noteTitle, doc.admin.noteBody)}
</section>`

  /* ---- platform ---- */
  const platform = `<section id="platform">${secHead(doc.platform.eyebrow, doc.platform.h2, doc.platform.note)}
  ${cardGrid(doc.platform.cards, [ICONS.server, ICONS.sliders, ICONS.power, ICONS.activity], 2)}
  ${note('warn', ICONS.alert, doc.platform.noteTitle, doc.platform.noteBody)}
</section>`

  /* ---- operator ---- */
  const checklist = doc.operator.checklist.map((c) => `<li>${inline(c)}</li>`).join('')
  const operator = `<section id="operator">${secHead(doc.operator.eyebrow, doc.operator.h2, doc.operator.note)}
  <h3>${inline(doc.operator.shapesTitle)}</h3>
  ${cardGrid(doc.operator.cards, [ICONS.server, ICONS.database, ICONS.layers], 3)}
  ${note('note', ICONS.shield, doc.operator.noteTitle, doc.operator.noteBody)}
  <h3>${inline(doc.operator.checklistTitle)}</h3>
  <div class="card"><ul class="plain">${checklist}</ul></div>
</section>`

  /* ---- request path ---- */
  const stages = doc.requestPath.stages
    .map((s, n) => `<li><span class="pipe-n">${n + 1}</span><h4>${inline(s.h)}</h4><p>${inline(s.p)}</p></li>`)
    .join('')
  const requestPath = `<section id="request-path">${secHead(doc.requestPath.eyebrow, doc.requestPath.h2, doc.requestPath.note)}<ol class="pipe">${stages}</ol></section>`

  /* ---- tenancy ---- */
  const chain = doc.tenancy.chain
    .map((c) => `<li><b>${inline(c.h)}</b><span>${inline(c.p)}</span></li>`)
    .join('')
  const tenancy = `<section id="tenancy">${secHead(doc.tenancy.eyebrow, doc.tenancy.h2, doc.tenancy.note)}
  <ol class="chain">${chain}</ol>
  ${note('note', ICONS.grid, doc.tenancy.noteTitle, doc.tenancy.noteBody)}
</section>`

  /* ---- troubleshooting ---- */
  const diag = doc.troubleshooting.diag
    .map((d) => {
      const code = 'code' in d && d.code ? codeBlock(d.code) : ''
      const p2 = 'p2' in d && d.p2 ? `<p>${inline(d.p2)}</p>` : ''
      return `<li><h4>${inline(d.h)}</h4><p>${inline(d.p)}</p>${code}${p2}</li>`
    })
    .join('')

  const otherIcons = [ICONS.lock, ICONS.info, ICONS.sliders, ICONS.webhook, ICONS.shield, ICONS.users]
  const others = doc.troubleshooting.others
    .map((o, i) => `<div class="card"><p class="card-title">${icon(otherIcons[i] ?? 'info')}${inline(o.title)}</p><p>${inline(o.body)}</p></div>`)
    .join('')

  const troubleshooting = `<section id="troubleshooting">${secHead(doc.troubleshooting.eyebrow, doc.troubleshooting.h2, doc.troubleshooting.note)}
  <div class="card" style="border-color:rgba(176,99,103,.26)">
    <p class="card-title" style="color:var(--warn)">${inline(doc.troubleshooting.bigTitle)}</p>
    <p>${inline(doc.troubleshooting.bigBody)}</p>
    <p style="margin-block-start:8px">${inline(doc.troubleshooting.bigBody2)}</p>
  </div>
  <ol class="diag" style="margin-block-start:20px">${diag}</ol>
  ${note('gold', ICONS.info, doc.troubleshooting.whyTitle, doc.troubleshooting.whyBody)}
  <h3>${inline(doc.troubleshooting.othersTitle)}</h3>
  <div class="grid-2">${others}</div>
</section>`

  /* ---- roles matrix ---- */
  // First column is the permission identifier; the remaining columns are roles.
  const headCells = doc.rolesMatrix.columns
    .map((c, i) => (i === 0 ? `<th>${inline(c)}</th>` : `<th class="num">${inline(c)}</th>`))
    .join('')

  const groups = doc.rolesMatrix.groups
    .map((g) => {
      const rows = g.perms
        .map((p) => {
          const cells = [p.v, p.i, p.m, p.a]
            .map((v) => `<td class="num ${v ? 'yes' : 'no'}">${v ? '✓' : '—'}</td>`)
            .join('')
          return `<tr><td class="perm">${esc(p.p)}</td>${cells}</tr>`
        })
        .join('')
      return `<tr class="grp"><td colspan="5">${inline(g.label)}</td></tr>${rows}`
    })
    .join('')

  const rolesMatrix = `<section id="roles-matrix">${secHead(doc.rolesMatrix.eyebrow, doc.rolesMatrix.h2, doc.rolesMatrix.note)}
  <div class="matrix-wrap"><table><thead><tr>${headCells}</tr></thead><tbody>${groups}</tbody></table></div>
</section>`

  /* ---- config ---- */
  const configRows = doc.config.rows
    .map(
      (r) =>
        `<tr><td><code>${esc(r.v)}</code></td><td class="perm">${esc(r.d)}</td><td>${inline(r.n)}</td></tr>`,
    )
    .join('')
  const config = `<section id="config">${secHead(doc.config.eyebrow, doc.config.h2, doc.config.note)}
  <div class="matrix-wrap"><table class="tbl"><tbody>${configRows}</tbody></table></div>
</section>`

  /* ---- scripts ---- */
  const list = (items: readonly string[]) => `<ul class="plain">${items.map((i) => `<li>${inline(i)}</li>`).join('')}</ul>`
  const scripts = `<section id="scripts">${secHead(doc.scripts.eyebrow, doc.scripts.h2, doc.scripts.note)}
  <div class="grid-2">
    <div class="card"><p class="card-title">${icon(ICONS.code)}${inline(doc.scripts.everydayTitle)}</p>${list(doc.scripts.everyday)}</div>
    <div class="card"><p class="card-title">${icon(ICONS.check)}${inline(doc.scripts.verifyTitle)}</p>${list(doc.scripts.verify)}</div>
  </div>
  ${note('note', ICONS.database, doc.scripts.noteTitle, doc.scripts.noteBody)}
</section>`

  const footer = `<footer class="foot"><span>${inline(doc.footer.left)}</span><span>${inline(doc.footer.right)}</span></footer>`

  /* ---- document ---- */
  return `<!doctype html>
<html lang="${esc(info.tag)}" dir="${dir}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(doc.meta.title)}</title>
<meta name="description" content="${esc(doc.meta.description)}" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=DM+Serif+Display&family=Outfit:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet" />${dir === 'rtl' ? '\n<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap" />' : ''}
<link rel="alternate" hreflang="x-default" href="index.html" />
${LOCALES.map((l) => `<link rel="alternate" hreflang="${esc(LOCALE_INFO[l].tag)}" href="${esc(LOCALE_INFO[l].file)}" />`).join('\n')}
<style>
${assets.css}
</style>
</head>
<body>
<div class="wrap">
<div class="layout">

<aside class="side">
  <div class="brand">
    <span class="brand-mark">${icon(ICONS.shield)}</span>
    <span class="brand-name">${esc(doc.brand.name)}</span>
  </div>
  <p class="brand-sub">${esc(doc.brand.sub)}</p>

  <div class="lang">
    <p class="nav-label">${esc(doc.langSwitcherLabel)}</p>
    <div class="lang-list">${langLinks}</div>
  </div>

  <nav id="nav">${navGroups}</nav>
</aside>

<main>
${hero}
${levels}
${inspector}
${supervisor}
${admin}
${platform}
${operator}
${requestPath}
${tenancy}
${troubleshooting}
${rolesMatrix}
${config}
${scripts}
${footer}
</main>
</div>
</div>
<script>
${assets.js}
</script>
</body>
</html>
`
}