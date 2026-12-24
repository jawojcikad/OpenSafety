/**
 * Deterministic demo data: 3 sites, 5 templates (2 full), a team, and ~10
 * weeks of inspections + corrective actions so charts have something to show.
 *
 *   bun run db:seed          (safe: skips when the database already has data)
 *   bun run db:reset         (wipe + push + seed)
 */
import { count, eq } from 'drizzle-orm'
import { db } from './client'
import {
  answers,
  auditLog,
  inspections,
  issues,
  sites,
  templateItems,
  templateSections,
  templates,
  users,
  type InspectionSnapshot,
  type ItemType,
  type SnapshotItem,
} from './schema'
import { hashPassword } from '../lib/password'
import { ensureDefaultOrg, upsertMembership } from '../lib/tenancy'
import { CHAIN_SEED, CHAIN_VERSION, chainHash } from '../lib/audit'
import { hueFromString, newId, randomToken } from '../lib/ids'
import { computeScore, type ScoredAnswer } from '../lib/score'
import { describeEnv } from '../env'

/* ------------------------------------------------------------------ *
 * deterministic PRNG so every seed produces the same demo data
 * ------------------------------------------------------------------ */
let seed = 42
const rand = (): number => {
  seed = (seed * 1664525 + 1013904223) % 4294967296
  return seed / 4294967296
}
const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!
const chance = (probability: number): boolean => rand() < probability
const intBetween = (min: number, max: number): number => min + Math.floor(rand() * (max - min + 1))

const daysAgo = (days: number, hour = 9): Date => {
  const date = new Date()
  date.setDate(date.getDate() - days)
  date.setHours(hour, intBetween(0, 59), 0, 0)
  return date
}

/* ------------------------------------------------------------------ *
 * content
 * ------------------------------------------------------------------ */

const TEAM = [
  { name: 'Anna Kowalski', email: 'anna@opensafety.dev', role: 'admin', jobTitle: 'HSE Manager' },
  { name: 'Marek Nowak', email: 'marek@opensafety.dev', role: 'manager', jobTitle: 'Site Supervisor' },
  { name: 'Piotr Zieliński', email: 'piotr@opensafety.dev', role: 'inspector', jobTitle: 'Safety Officer' },
  { name: 'Katarzyna Leśniak', email: 'katarzyna@opensafety.dev', role: 'inspector', jobTitle: 'Field Inspector' },
  { name: 'Tomasz Wójcik', email: 'tomasz@opensafety.dev', role: 'inspector', jobTitle: 'Maintenance Lead' },
] as const

const SITES = [
  {
    name: 'Warsaw Plant — Hall A',
    code: 'WAW-A',
    region: 'Mazowieckie',
    address: 'ul. Przemysłowa 14, 02-232 Warszawa',
    contactName: 'Marek Nowak',
  },
  {
    name: 'Kraków Logistics Centre',
    code: 'KRK-L',
    region: 'Małopolskie',
    address: 'ul. Magazynowa 7, 30-001 Kraków',
    contactName: 'Katarzyna Leśniak',
  },
  {
    name: 'Gdańsk Construction Site',
    code: 'GDN-C',
    region: 'Pomorskie',
    address: 'ul. Portowa 22, 80-001 Gdańsk',
    contactName: 'Tomasz Wójcik',
  },
] as const

interface ItemSeed {
  prompt: string
  type: ItemType
  critical?: boolean
  weight?: number
  required?: boolean
  guidance?: string
  minPass?: number
  maxValue?: number
  options?: string[]
  passOptions?: string[]
}

interface SectionSeed {
  title: string
  description?: string
  items: ItemSeed[]
}

const TEMPLATES: {
  name: string
  category: string
  description: string
  sections: SectionSeed[]
}[] = [
  {
    name: 'Daily Production Floor Check',
    category: 'Daily operations',
    description: 'Short shift-start walk-through covering housekeeping, guarding and PPE.',
    sections: [
      {
        title: 'Housekeeping & access',
        items: [
          { prompt: 'Walkways and emergency exits are clear of obstructions', type: 'yesno', critical: true },
          { prompt: 'Spillages have been cleaned or barriered', type: 'yesno', weight: 2 },
          { prompt: 'Housekeeping standard (1–5)', type: 'rating', minPass: 4, weight: 2, guidance: '1 = unacceptable, 5 = exemplary' },
          { prompt: 'Waste containers are not overfilled', type: 'yesno' },
        ],
      },
      {
        title: 'Machine guarding',
        items: [
          { prompt: 'All operational guards are fitted and undamaged', type: 'yesno', critical: true, weight: 3 },
          { prompt: 'Emergency stops are unobstructed and tested', type: 'yesno', critical: true },
          { prompt: 'Lock-out / tag-out stations are stocked', type: 'yesno', weight: 2 },
          { prompt: 'Interlocks functional on the main line', type: 'yesno', weight: 2 },
        ],
      },
      {
        title: 'PPE & housekeeping detail',
        items: [
          { prompt: 'PPE signage matches the current task', type: 'yesno' },
          { prompt: 'Damaged PPE items removed from the floor', type: 'yesno' },
          { prompt: 'Number of missing guards found', type: 'number', maxValue: 0, weight: 3 },
          { prompt: 'Photo evidence of the worst finding', type: 'photo', required: false },
          { prompt: 'Inspector notes', type: 'text', required: false },
        ],
      },
    ],
  },
  {
    name: 'Monthly Safety Audit',
    category: 'Compliance audit',
    description: 'Management-level audit against the full safety management system.',
    sections: [
      {
        title: 'Safety management system',
        items: [
          { prompt: 'Risk assessment reviewed within the last 12 months', type: 'yesno', critical: true, weight: 3 },
          { prompt: 'Method statements available for all high-risk tasks', type: 'yesno', critical: true, weight: 3 },
          { prompt: 'Incident register up to date', type: 'yesno', weight: 2 },
          { prompt: 'Audit findings closed on time (last 90 days)', type: 'rating', minPass: 4, weight: 2 },
          { prompt: 'Date of the last management review', type: 'date', required: false },
        ],
      },
      {
        title: 'Fire & emergency',
        items: [
          { prompt: 'Fire extinguishers in date and sealed', type: 'yesno', critical: true },
          { prompt: 'Escape routes signed and illuminated', type: 'yesno', critical: true, weight: 2 },
          { prompt: 'Assembly points marked and accessible', type: 'yesno' },
          { prompt: 'Emergency lighting test result', type: 'choice', options: ['Pass', 'Fail'], passOptions: ['Pass'], weight: 2 },
        ],
      },
      {
        title: 'Chemical & environmental',
        items: [
          { prompt: 'Safety Data Sheets available for every chemical on site', type: 'yesno', critical: true, weight: 2 },
          { prompt: 'COSHH/chemical training records complete', type: 'yesno' },
          { prompt: 'Spill kit contents checked this month', type: 'yesno' },
          { prompt: 'Waste manifests filed', type: 'yesno', required: false },
        ],
      },
      {
        title: 'Welfare & ergonomics',
        items: [
          { prompt: 'Noise levels measured in the last 12 months', type: 'yesno', weight: 2 },
          { prompt: 'Manual handling aids available where required', type: 'yesno' },
          { prompt: 'Welfare facilities clean and stocked', type: 'rating', minPass: 3 },
          { prompt: 'Audit score from 0–100', type: 'number', maxValue: 40, required: false },
        ],
      },
    ],
  },
  {
    name: 'Pre-Use Plant & Equipment Check',
    category: 'Pre-use check',
    description: 'Operator-facing check carried out before every shift.',
    sections: [
      {
        title: 'Operator checks',
        items: [
          { prompt: 'Pre-use checklist completed for this machine today', type: 'yesno', critical: true },
          { prompt: 'No defects reported on the previous shift', type: 'yesno', critical: true },
          { prompt: 'Seatbelt / restraint functional', type: 'yesno', weight: 2 },
          { prompt: 'Reverse alarm audible', type: 'yesno' },
          { prompt: 'Machine condition (1–5)', type: 'rating', minPass: 4, weight: 2 },
        ],
      },
      {
        title: 'Operator declaration',
        items: [
          { prompt: 'Operator name', type: 'text', required: false },
          { prompt: 'Machine serial number', type: 'text', required: false },
          { prompt: 'Photo of any defect found', type: 'photo', required: false },
        ],
      },
    ],
  },
  {
    name: 'Construction Site Daily Walk',
    category: 'Construction',
    description: 'Daily walk covering access, excavations, working at height and plant.',
    sections: [
      {
        title: 'Site access & excavations',
        items: [
          { prompt: 'Access routes safe and signed', type: 'yesno', critical: true },
          { prompt: 'Excavations fenced and signed', type: 'yesno', critical: true, weight: 3 },
          { prompt: 'Water pumped from excavations', type: 'yesno' },
          { prompt: 'Number of open excavations without shoring', type: 'number', maxValue: 0, weight: 3 },
        ],
      },
      {
        title: 'Working at height',
        items: [
          { prompt: 'Edge protection complete on all open floors', type: 'yesno', critical: true, weight: 3 },
          { prompt: 'Scaffold tags current and visible', type: 'yesno', critical: true },
          { prompt: 'PPE worn on the active floors', type: 'rating', minPass: 4, weight: 2 },
        ],
      },
      {
        title: 'Plant & permits',
        items: [
          { prompt: 'Permit to work issued where required', type: 'yesno', critical: true },
          { prompt: 'Plant checks completed', type: 'yesno' },
          { prompt: 'Notes for the site manager', type: 'text', required: false },
        ],
      },
    ],
  },
  {
    name: 'Vehicle & Fleet Inspection',
    category: 'Logistics',
    description: 'Walk-around inspection for vans, trucks and site vehicles.',
    sections: [
      {
        title: 'Exterior & safety',
        items: [
          { prompt: 'Tyres within legal tread depth', type: 'yesno', critical: true, weight: 2 },
          { prompt: 'Lights, indicators and reflectors operational', type: 'yesno', weight: 2 },
          { prompt: 'Mirrors clean and adjusted', type: 'yesno' },
          { prompt: 'Load restraint equipment present', type: 'yesno', critical: true },
        ],
      },
      {
        title: 'Cabin & documentation',
        items: [
          { prompt: 'Seat belts present and functional', type: 'yesno', critical: true },
          { prompt: 'Registration document valid', type: 'date', required: false },
          { prompt: 'Cab condition (1–5)', type: 'rating', minPass: 4 },
        ],
      },
    ],
  },
]

/* ------------------------------------------------------------------ *
 * seed
 * ------------------------------------------------------------------ */

async function main(): Promise<void> {
  console.log('Seeding OpenSafety demo data…', describeEnv())

  // The demo lives in its own instance; every generated row is scoped to it.
  const org = await ensureDefaultOrg()

  const [existing] = await db.select({ value: count() }).from(users)
  if ((existing?.value ?? 0) > 0) {
    console.log('  users already present — nothing to do. Use `bun run db:reset` for a clean slate.')
    return
  }

  const passwordHash = await hashPassword('safety2026')

  const userRows = TEAM.map((member) => ({
    id: newId('usr'),
    name: member.name,
    email: member.email,
    passwordHash,
    role: member.role,
    jobTitle: member.jobTitle,
    avatarHue: hueFromString(member.email),
    isActive: true,
    createdAt: daysAgo(120),
  }))
  await db.insert(users).values(userRows)
  const admin = userRows[0]!

  // Anna runs the platform itself (control-plane access), the rest are members.
  await db.update(users).set({ isPlatformAdmin: true }).where(eq(users.id, admin.id))
  for (const [index, member] of userRows.entries()) {
    await upsertMembership({
      orgId: org.id,
      userId: member.id,
      role: member.role === 'admin' ? 'admin' : member.role === 'manager' ? 'manager' : 'inspector',
      invitedBy: admin.id,
    })
    void index
  }
  const inspectors = userRows.filter((user) => user.role === 'inspector')

  const siteRows = SITES.map((site) => ({
    id: newId('sit'),
    name: site.name,
    code: site.code,
    address: site.address,
    region: site.region,
    contactName: site.contactName,
    orgId: org.id,
    qrToken: randomToken(12),
    isActive: true,
    createdBy: admin.id,
    createdAt: daysAgo(120),
  }))
  await db.insert(sites).values(siteRows)

  const templateRows: {
    id: string
    name: string
    description: string
    category: string
    qrToken: string
    itemCount: number
    criticalCount: number
  }[] = []

  for (const template of TEMPLATES) {
    const templateId = newId('tpl')
    const itemCount = template.sections.reduce((total, section) => total + section.items.length, 0)
    const criticalCount = template.sections.reduce(
      (total, section) => total + section.items.filter((item) => item.critical).length,
      0,
    )

    await db.insert(templates).values({
      id: templateId,
      name: template.name,
      description: template.description,
      category: template.category,
      version: 1,
      isArchived: false,
      itemCount,
      criticalCount,
      timesUsed: 0,
      orgId: org.id,
      qrToken: randomToken(12),
      createdBy: admin.id,
      createdAt: daysAgo(115),
      updatedAt: daysAgo(20),
    })
    templateRows.push({ id: templateId, name: template.name, description: template.description, category: template.category, qrToken: randomToken(12), itemCount, criticalCount })

    for (const [sectionIndex, section] of template.sections.entries()) {
      const sectionId = newId('sec')
      await db.insert(templateSections).values({
        id: sectionId,
        templateId,
        title: section.title,
        description: section.description ?? null,
        order: sectionIndex,
      })

      for (const [itemIndex, item] of section.items.entries()) {
        await db.insert(templateItems).values({
          id: newId('itm'),
          sectionId,
          prompt: item.prompt,
          guidance: item.guidance ?? null,
          type: item.type,
          required: item.required ?? true,
          allowNa: true,
          weight: item.weight ?? 1,
          critical: item.critical ?? false,
          minPass: item.minPass ?? null,
          maxValue: item.maxValue ?? null,
          options: item.options ?? null,
          passOptions: item.passOptions ?? null,
          order: itemIndex,
        })
      }
    }
  }

  // Snapshots mirror the freshly created template items.
  const snapshots = new Map<string, InspectionSnapshot>()
  for (const template of TEMPLATES) {
    const row = templateRows.find((candidate) => candidate.name === template.name)!
    const sectionRows = (
      await db.select().from(templateSections).where(eq(templateSections.templateId, row.id))
    ).sort((a, b) => a.order - b.order)
    const itemRows = await db.select().from(templateItems)
    const snapshotSections: InspectionSnapshot['sections'] = []
    for (const section of sectionRows) {
      const items = itemRows
        .filter((item) => item.sectionId === section.id)
        .sort((a, b) => a.order - b.order)
        .map(
          (item): SnapshotItem => ({
            id: item.id,
            prompt: item.prompt,
            guidance: item.guidance,
            type: item.type,
            required: item.required,
            allowNa: item.allowNa,
            weight: item.weight,
            critical: item.critical,
            minPass: item.minPass,
            maxValue: item.maxValue,
            options: item.options,
            passOptions: item.passOptions,
          }),
        )
      snapshotSections.push({ id: section.id, title: section.title, description: section.description, items })
    }
    snapshots.set(row.id, {
      templateId: row.id,
      templateName: template.name,
      templateVersion: 1,
      category: template.category,
      sections: snapshotSections,
    })
  }

  /* --- inspections + answers + issues ------------------------------- */

  const inspectionRows: (typeof inspections.$inferInsert)[] = []
  const answerRows: (typeof answers.$inferInsert)[] = []
  const issueDrafts: {
    inspectionId: string
    siteId: string
    item: SnapshotItem
    severity: 'low' | 'medium' | 'high' | 'critical'
    section: string
    answerId: string
  }[] = []

  let sequence = 0

  for (let day = 68; day >= 0; day -= 1) {
    const weekday = new Date(Date.now() - day * 86_400_000).getDay()
    const isWeekend = weekday === 0 || weekday === 6
    // ~1.7 inspections per day, nothing on some Sundays.
    const countToday = isWeekend ? intBetween(0, 1) : intBetween(1, 3)
    if (countToday === 0) continue

    for (let n = 0; n < countToday; n += 1) {
      const templateRow = pick(templateRows)
      const snapshot = snapshots.get(templateRow.id)!
      const site = pick(siteRows)
      const inspector = pick(inspectors)
      const startedAt = daysAgo(day, intBetween(6, 16))

      // Health drifts over time: earlier inspections score worse.
      const health = 0.62 + (1 - day / 70) * 0.3
      const inspectionId = newId('ins')
      sequence += 1

      const inspectionRow: typeof inspections.$inferSelect = {
        id: inspectionId,
        code: `INS-${new Date().getFullYear()}-${String(sequence).padStart(4, '0')}`,
        title: `${snapshot.templateName} — ${site.name}`,
        templateId: templateRow.id,
        templateVersion: 1,
        siteId: site.id,
        inspectorId: inspector.id,
        assigneeId: inspector.id,
        status: 'submitted' as const,
        snapshot,
        orgId: org.id,
        progress: 100,
        answeredCount: 0,
        itemCount: 0,
        score: null,
        maxScore: null,
        compliancePct: null,
        hasCriticalFail: false,
        notes: chance(0.3) ? 'Recurring theme: guarding discipline improves when pre-use checks are signed off.' : null,
        scheduledFor: null,
        closedAt: null,
        clientId: null,
        startedAt,
        submittedAt: new Date(startedAt.getTime() + intBetween(12, 55) * 60_000),
        durationSec: intBetween(720, 3300),
        createdAt: startedAt,
        updatedAt: startedAt,
      }
      inspectionRows.push(inspectionRow)

      // Leave a couple of drafts in progress so the UI has "live" work.
      const inProgress = day <= 2 && n === 0
      if (inProgress) {
        const partial = snapshot.sections[0]!.items.slice(0, 2)
        for (const item of partial) {
          answerRows.push({
            id: newId('ans'),
            inspectionId,
            itemId: item.id,
            value: item.type === 'yesno' ? true : item.type === 'rating' ? 5 : null,
            compliant: true,
            na: false,
            clientUpdatedAt: startedAt,
            updatedAt: startedAt,
            updatedBy: inspector.id,
          })
        }
        continue
      }

      const scored: ScoredAnswer[] = []
      const createdAt = inspectionRow.submittedAt!

      for (const section of snapshot.sections) {
        for (const item of section.items) {
          const isTextual = ['text', 'date', 'signature'].includes(item.type)
          const skip = !item.required && chance(0.5)
          const na = !isTextual && chance(0.04)
          const compliant = na ? null : chance(health) || isTextual

          let value: unknown = null
          if (!na && !skip) {
            switch (item.type) {
              case 'yesno':
                value = compliant === true
                break
              case 'rating':
                value = compliant === true ? intBetween(item.minPass ?? 4, 5) : intBetween(1, 3)
                break
              case 'choice':
                value = compliant === true ? 'Pass' : 'Fail'
                break
              case 'number':
                value = compliant === true ? 0 : intBetween(1, 4)
                break
              case 'date':
                value = daysAgo(intBetween(10, 90)).toISOString().slice(0, 10)
                break
              case 'text':
                value = pick([
                  'Area checked with supervisor present.',
                  'Follow-up scheduled with the maintenance team.',
                  'No further observations.',
                  'Discussed at the morning briefing.',
                ])
                break
              default:
                value = null
            }
          }

          const answerId = newId('ans')
          if (skip) continue

          answerRows.push({
            id: answerId,
            inspectionId,
            itemId: item.id,
            value: value as never,
            compliant: compliant ?? null,
            na,
            note: compliant === false && chance(0.35) ? 'Observed during the walk, photograph attached on site.' : null,
            clientUpdatedAt: createdAt,
            updatedAt: createdAt,
            updatedBy: inspector.id,
          })

          scored.push({
            itemId: item.id,
            sectionId: section.id,
            sectionTitle: section.title,
            item,
            value: value as never,
            compliant: compliant ?? null,
            na,
            note: null,
            photoIds: null,
            clientUpdatedAt: createdAt,
            updatedAt: createdAt,
            judged: compliant !== null,
          })

          if (compliant === false) {
            issueDrafts.push({
              inspectionId,
              siteId: site.id,
              item,
              section: section.title,
              severity: item.critical ? 'critical' : chance(0.25) ? 'high' : chance(0.5) ? 'medium' : 'low',
              answerId,
            })
          }
        }
      }

      const result = computeScore(snapshot, scored)
      inspectionRow.score = result.maxScore === 0 ? null : result.score
      inspectionRow.maxScore = result.maxScore === 0 ? null : result.maxScore
      inspectionRow.compliancePct = result.compliancePct
      inspectionRow.answeredCount = result.answeredCount
      inspectionRow.itemCount = result.itemCount
      inspectionRow.hasCriticalFail = result.hasCriticalFail
      inspectionRow.progress = result.progress
    }
  }

  for (const row of inspectionRows) await db.insert(inspections).values(row)
  for (const row of answerRows) await db.insert(answers).values(row)
  for (const templateRow of templateRows) {
    const used = inspectionRows.filter((row) => row.templateId === templateRow.id).length
    await db.update(templates).set({ timesUsed: used }).where(eq(templates.id, templateRow.id))
  }

  /* --- corrective actions ------------------------------------------- */

  const RESOLUTIONS = [
    'Guard refitted and machine re-isolated. Added to the pre-use check.',
    'SOP updated and toolbox talk delivered to the shift.',
    'Replacement part fitted, verified during the follow-up walk.',
    'Area re-marked and access restricted until permanent repair.',
    'Training refreshed for all operators on this line.',
  ]

  const issueRows: (typeof issues.$inferInsert)[] = []
  let issueSequence = 0

  for (const draft of issueDrafts) {
    issueSequence += 1
    // Age and lifecycle state come from the source inspection's date.
    const source = inspectionRows.find((row) => row.id === draft.inspectionId)!
    const createdAt = new Date((source.submittedAt ?? source.startedAt).getTime() + 30 * 60_000)
    const ageInDays = Math.floor((Date.now() - createdAt.getTime()) / 86_400_000)

    // Older findings are mostly closed; recent ones stay open.
    const roll = rand()
    let status: 'open' | 'in_progress' | 'blocked' | 'resolved' | 'closed' = 'open'
    if (ageInDays > 21) status = roll > 0.25 ? 'closed' : 'resolved'
    else if (ageInDays > 9) status = roll > 0.45 ? 'resolved' : roll > 0.15 ? 'in_progress' : 'open'
    else status = roll > 0.3 ? 'in_progress' : 'open'

    const dueDays = draft.severity === 'critical' ? 1 : draft.severity === 'high' ? 3 : draft.severity === 'medium' ? 7 : 14
    const dueDate = new Date(createdAt.getTime() + dueDays * 86_400_000)
    const assignee = pick(userRows)

    issueRows.push({
      id: newId('iss'),
      code: `ACT-${new Date().getFullYear()}-${String(issueSequence).padStart(4, '0')}`,
      title: draft.item.prompt.slice(0, 180),
      description: `Raised automatically from ${source.code} during “${draft.section}”. Verify, correct and record evidence.`,
      severity: draft.severity,
      status,
      category: 'Field observation',
      orgId: org.id,
      siteId: draft.siteId,
      inspectionId: draft.inspectionId,
      answerId: draft.answerId,
      itemId: draft.item.id,
      prompt: draft.item.prompt,
      photoIds: null,
      assigneeId: assignee.id,
      dueDate,
      rootCause: status === 'open' ? null : pick(['Human factors', 'Process gap', 'Equipment defect', 'Training']),
      immediateAction:
        draft.severity === 'critical' || draft.severity === 'high'
          ? 'Area isolated and temporary control applied pending permanent fix.'
          : null,
      createdBy: source.inspectorId,
      resolvedAt: status === 'resolved' || status === 'closed' ? new Date(createdAt.getTime() + intBetween(1, 8) * 86_400_000) : null,
      resolutionNote: status === 'resolved' || status === 'closed' ? pick(RESOLUTIONS) : null,
      verifiedAt: status === 'closed' ? new Date(createdAt.getTime() + intBetween(2, 10) * 86_400_000) : null,
      verifiedBy: status === 'closed' ? admin.id : null,
      closedAt: status === 'closed' ? new Date(createdAt.getTime() + intBetween(2, 10) * 86_400_000) : null,
      createdAt,
      updatedAt: createdAt,
    })
  }

  for (const row of issueRows) await db.insert(issues).values(row)

  // A few live, user-facing actions with realistic notes.
  const liveActions = [
    {
      title: 'Replace missing guard on conveyor CV-14',
      severity: 'critical' as const,
      status: 'in_progress' as const,
      hoursAgo: 6,
      dueInDays: 0,
      immediateAction: 'Conveyor locked out and tagged. Production on manual bypass.',
    },
    {
      title: 'Fire extinguisher in Hall A B2 out of date',
      severity: 'high' as const,
      status: 'open' as const,
      hoursAgo: 27,
      dueInDays: 2,
      immediateAction: 'Replacement unit on order, unit swapped with adjacent bay.',
    },
    {
      title: 'Update excavation permit board on site GDN-C',
      severity: 'medium' as const,
      status: 'blocked' as const,
      hoursAgo: 52,
      dueInDays: 5,
      immediateAction: null,
    },
  ]

  for (const action of liveActions) {
    const createdAt = new Date(Date.now() - action.hoursAgo * 3_600_000)
    const site = pick(siteRows)
    issueRows.push({
      id: newId('iss'),
      code: `ACT-${new Date().getFullYear()}-${String(++issueSequence).padStart(4, '0')}`,
      title: action.title,
      description:
        'Manually raised from the field. Attach photos of the defect, the fix and a post-fix verification shot.',
      severity: action.severity,
      status: action.status,
      category: 'Manual observation',
      orgId: org.id,
      siteId: site.id,
      inspectionId: null,
      answerId: null,
      itemId: null,
      prompt: null,
      photoIds: null,
      assigneeId: admin.id,
      dueDate: new Date(Date.now() + action.dueInDays * 86_400_000),
      immediateAction: action.immediateAction,
      createdBy: admin.id,
      createdAt,
      updatedAt: createdAt,
    })
  }
  await db.insert(issues).values(issueRows.slice(-liveActions.length))

  // A believable audit trail so the activity feed is not empty on first login.
  const auditRows: (typeof auditLog.$inferInsert)[] = []
  const recentInspections = [...inspectionRows]
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
    .slice(0, 26)

  for (const row of recentInspections) {
    const inspector = userRows.find((user) => user.id === row.inspectorId) ?? admin
    auditRows.push({
      id: newId('aud'),
      at: row.submittedAt ?? row.startedAt,
      userId: inspector.id,
      actorName: inspector.name,
      orgId: org.id,
      action: 'inspection.submitted',
      entity: 'inspection',
      entityId: row.id,
      summary: `${inspector.name} submitted ${row.code} — ${row.compliancePct ?? 0}% compliant${row.hasCriticalFail ? ' (critical fail)' : ''}`,
      meta: { score: row.score, maxScore: row.maxScore },
    })
  }

  for (const row of issueRows.slice(-8)) {
    const author = userRows.find((user) => user.id === row.createdBy) ?? admin
    auditRows.push({
      id: newId('aud'),
      at: row.createdAt,
      userId: author.id,
      actorName: author.name,
      orgId: org.id,
      action: 'issue.created',
      entity: 'issue',
      entityId: row.id ?? null,
      summary: `${author.name} raised ${row.code} (${row.severity}) — ${String(row.title).slice(0, 70)}`,
      meta: { severity: row.severity },
    })
  }

  auditRows.sort((a, b) => a.at.getTime() - b.at.getTime())

  // Chain the seeded trail with the current v2 formula so the tamper check
  // starts green on a fresh database.
  let previousHash = CHAIN_SEED
  auditRows.forEach((row, index) => {
    row.seq = index + 1
    row.chainVersion = CHAIN_VERSION
    const hash = chainHash(
      {
        orgId: row.orgId,
        action: row.action,
        entity: row.entity,
        entityId: row.entityId,
        summary: row.summary,
        at: row.at,
        seq: row.seq,
        userId: row.userId,
        actorName: row.actorName,
        ...(row.meta !== undefined ? { meta: row.meta } : {}),
        ...(row.ip !== undefined ? { ip: row.ip } : {}),
      } as Parameters<typeof chainHash>[0],
      previousHash,
      CHAIN_VERSION,
    )
    row.prevHash = previousHash
    row.hash = hash
    previousHash = hash
  })
  for (const row of auditRows) await db.insert(auditLog).values(row)

  const [inspectionCount] = await db.select({ value: count() }).from(inspections)
  const [issueCount] = await db.select({ value: count() }).from(issues)
  const [answerCount] = await db.select({ value: count() }).from(answers)

  console.log(`  ✓ ${org.name} (${org.slug}) · ${userRows.length} users`)
  console.log(`  ✓ ${siteRows.length} sites`)
  console.log(`  ✓ ${templateRows.length} templates (${templateRows.reduce((total, row) => total + row.itemCount, 0)} items)`)
  console.log(`  ✓ ${inspectionCount?.value ?? 0} inspections, ${answerCount?.value ?? 0} answers`)
  console.log(`  ✓ ${issueCount?.value ?? 0} corrective actions`)
  console.log('\n  Sign in with any of:')
  for (const user of TEAM.slice(0, 3)) console.log(`    ${user.email}  /  safety2026   (${user.role})`)
  console.log('')
}

await main()
process.exit(0)
