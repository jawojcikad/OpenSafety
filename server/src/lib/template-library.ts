import type { ItemType } from '../db/schema'
import { ITEM_TYPES } from '../db/schema'

export interface LibraryTemplateItem {
  prompt: string
  guidance?: string
  type: ItemType
  required?: boolean
  allowNa?: boolean
  weight?: number
  critical?: boolean
  minPass?: number | null
  maxValue?: number | null
  options?: string[] | null
  passOptions?: string[] | null
}

export interface LibraryTemplateSection {
  title: string
  description?: string
  items: LibraryTemplateItem[]
}

export interface LibraryTemplate {
  slug: string
  name: string
  standard: string
  category: string
  description: string
  sections: LibraryTemplateSection[]
}

/**
 * Curated, standards-aligned starter checklists ready for one-click install.
 * Every template includes real section structure, guidance notes, weights, and
 * critical-failure markers so teams can run real audits on day one.
 */
export const TEMPLATE_LIBRARY: readonly LibraryTemplate[] = [
  {
    slug: 'iso-45001',
    name: 'ISO 45001:2018 Internal OH&S Audit',
    standard: 'ISO 45001',
    category: 'Compliance Audit',
    description:
      'Clause-aligned internal occupational health and safety management system audit covering leadership, hazard controls, emergency preparedness, and CAPA.',
    sections: [
      {
        title: 'Context, Leadership & Worker Participation (Clauses 4–5)',
        items: [
          {
            prompt: 'Current OH&S policy is signed, dated, and communicated to all workers on site',
            guidance: 'Verify posted copies or digital acknowledgement records for current shift personnel.',
            type: 'yesno',
            weight: 2,
          },
          {
            prompt: 'Workers and safety representatives participate in hazard identification and incident reviews',
            type: 'yesno',
            weight: 2,
          },
          {
            prompt: 'Roles, responsibilities, and stop-work authority are clearly understood by interviewed staff',
            type: 'rating',
            minPass: 4,
            weight: 2,
          },
        ],
      },
      {
        title: 'Hazard Identification, Operational Control & Hierarchy (Clauses 6 & 8)',
        items: [
          {
            prompt: 'Risk assessments are current (reviewed within 12 months or after process changes)',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Hierarchy of controls (elimination, substitution, engineering, admin, PPE) is applied in practice',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Permit-to-work controls are active for high-risk tasks (hot work, confined space, height, LOTO)',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Contractors and visitors complete documented safety induction before entering operational areas',
            type: 'yesno',
            weight: 2,
          },
        ],
      },
      {
        title: 'Emergency Preparedness & Performance Evaluation (Clauses 8.2, 9–10)',
        items: [
          {
            prompt: 'Emergency evacuation drill conducted within the last 12 months with documented lessons learned',
            type: 'yesno',
            weight: 2,
          },
          {
            prompt: 'Previous corrective actions (CAPAs) were verified for effectiveness rather than merely closed',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Lead auditor summary observations',
            type: 'text',
            required: false,
            weight: 0,
          },
          {
            prompt: 'Lead auditor sign-off',
            type: 'signature',
            weight: 0,
          },
        ],
      },
    ],
  },
  {
    slug: 'osha-1910',
    name: 'OSHA 1910 General Industry Safety Walkaround',
    standard: 'OSHA 1910',
    category: 'General Safety',
    description:
      'Monthly facility walkaround aligned with 29 CFR 1910 covering walking-working surfaces, exits, electrical safety, machine guarding, and HazCom.',
    sections: [
      {
        title: 'Walking-Working Surfaces & Egress (Subparts D & E)',
        items: [
          {
            prompt: 'Aisles, walkways, and stairs are clean, dry, marked, and free from trip hazards',
            type: 'yesno',
            weight: 2,
          },
          {
            prompt: 'All emergency exit doors are unlocked from inside, unobstructed, and clearly illuminated',
            guidance: 'Zero-tolerance check under 1910.37 — immediate action required if blocked.',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Elevated platforms and mezzanines (>= 4 ft / 1.2 m) have intact guardrails and toeboards',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
        ],
      },
      {
        title: 'Machine Guarding & Electrical (Subparts O & S)',
        items: [
          {
            prompt: 'Point-of-operation guards and interlocks are installed, functional, and not bypassed',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Electrical panels have at least 36 in (91 cm) unobstructed clearance and closed dead-fronts',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Extension cords are undamaged, properly grounded, and not used as permanent wiring',
            type: 'yesno',
            weight: 2,
          },
        ],
      },
      {
        title: 'HazCom, PPE & First Aid (Subparts I, K & Z)',
        items: [
          {
            prompt: 'All secondary chemical containers have legible GHS labels and Safety Data Sheets are accessible',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Eyewash and emergency shower stations are unobstructed and weekly flush logs are current',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Required PPE (eye, hearing, hand, foot) is worn properly in posted zones',
            type: 'yesno',
            weight: 2,
          },
        ],
      },
    ],
  },
  {
    slug: 'forklift-daily',
    name: 'Forklift & PIT Daily Pre-Shift Inspection',
    standard: 'OSHA 1910.178',
    category: 'Fleet & Equipment',
    description:
      'Mandatory operator pre-operation walkaround and function test for counterbalance forklifts, reach trucks, and powered pallet jacks.',
    sections: [
      {
        title: 'Visual Walkaround (Key Off)',
        items: [
          {
            prompt: 'Truck asset / fleet ID',
            type: 'text',
            weight: 0,
          },
          {
            prompt: 'Forks, carriage, backrest, and mast chains show no cracks, bends, or missing locking pins',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Tires and wheels are intact with no chunking, flat spots, or loose lug nuts',
            type: 'yesno',
            weight: 2,
          },
          {
            prompt: 'No hydraulic, oil, coolant, or battery electrolyte leaks under the truck',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Overhead guard, load capacity data plate, and seatbelt are intact and readable',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
        ],
      },
      {
        title: 'Operational & Safety Checks (Key On)',
        items: [
          {
            prompt: 'Service brake and parking brake stop and hold the truck cleanly',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Steering, lift, tilt, and side-shift operate smoothly without hesitation or abnormal noise',
            type: 'yesno',
            weight: 2,
          },
          {
            prompt: 'Horn, headlights, strobe beacon, and reverse alarm/blue-spot light all work',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Battery charge / LPG fuel level (%)',
            type: 'number',
            maxValue: 100,
            required: false,
            weight: 0,
          },
          {
            prompt: 'Operator signature',
            type: 'signature',
            weight: 0,
          },
        ],
      },
    ],
  },
  {
    slug: 'loto-audit',
    name: 'Lockout / Tagout (LOTO) Energy Control Audit',
    standard: 'OSHA 1910.147',
    category: 'High-Risk Work',
    description:
      'Periodic field verification of hazardous energy isolation procedures during maintenance, clearing jams, and equipment servicing.',
    sections: [
      {
        title: 'Procedure & Isolation Preparation',
        items: [
          {
            prompt: 'Machine-specific written LOTO procedure is posted or in hand at the point of work',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'All energy sources (electrical, pneumatic, hydraulic, gravity, thermal, spring) are identified',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Affected area operators were notified before shutdown and isolation',
            type: 'yesno',
            weight: 2,
          },
        ],
      },
      {
        title: 'Lock Application & Zero-Energy Verification',
        items: [
          {
            prompt: 'Each authorized worker applied their own personal keyed lock and photo/name danger tag',
            guidance: 'Never share a lock or rely on a tag alone when a lockable isolation point exists.',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Stored energy bled/blocked and "Try-Start" zero-energy test performed before work began',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Photo evidence of applied locks and group lockbox (if applicable)',
            type: 'photo',
            required: false,
            weight: 0,
          },
          {
            prompt: 'Verifier signature',
            type: 'signature',
            weight: 0,
          },
        ],
      },
    ],
  },
  {
    slug: 'fire-safety',
    name: 'Fire Extinguisher & Life Safety Monthly Check',
    standard: 'NFPA 10 / EN 3',
    category: 'Fire Safety',
    description:
      'Monthly inspection of portable fire extinguishers, hose reels, fire doors, alarms, and assembly signage.',
    sections: [
      {
        title: 'Portable Fire Extinguishers',
        items: [
          {
            prompt: 'Extinguishers are mounted in designated locations, visible, and unobstructed',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Pressure gauge needle is in the green operable range (or CO2 weight tag within tolerance)',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Safety pin and tamper seal are intact with no physical denting, corrosion, or hose blockage',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Annual professional servicing tag is within 12 months',
            type: 'yesno',
            weight: 2,
          },
        ],
      },
      {
        title: 'Fire Doors, Alarms & Escape Routes',
        items: [
          {
            prompt: 'Fire doors close fully on their own and are never wedged or propped open',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Manual call points, alarm panel, and emergency exit lighting show normal status (no faults)',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Combustible materials are stored away from ignition sources and electrical rooms',
            type: 'yesno',
            weight: 2,
          },
        ],
      },
    ],
  },
  {
    slug: 'warehouse-racking',
    name: 'Warehouse Pallet Racking & Storage Inspection',
    standard: 'EN 15635 / RMI',
    category: 'Warehouse & Logistics',
    description:
      'Structured visual inspection of selective pallet racking uprights, beams, floor anchors, load notices, and aisle protection.',
    sections: [
      {
        title: 'Structure, Uprights & Floor Anchors',
        items: [
          {
            prompt: 'Upright columns and diagonal bracing show no impact bends exceeding EN 15635 green limits',
            guidance: 'Any red-risk deflection (>3 mm over 1 m) requires immediate offloading and cordoning.',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Baseplates sit flush on the floor with all anchor bolts present and tight',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Column guards and end-of-aisle barriers are installed and undamaged',
            type: 'yesno',
            weight: 2,
          },
        ],
      },
      {
        title: 'Beams, Pallets & Load Limits',
        items: [
          {
            prompt: 'All beam connector safety lock pins are in place and beams show no permanent sag',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Maximum bay and beam load notices are posted at every aisle end and respected',
            type: 'yesno',
            weight: 2,
          },
          {
            prompt: 'Pallets are undamaged, squarely seated, and shrink-wrapped without overhanging aisles',
            type: 'yesno',
            weight: 2,
          },
          {
            prompt: 'Highest damage classification observed',
            type: 'choice',
            options: ['Green (Safe)', 'Amber (Monitor / Repair <4w)', 'Red (Offload Immediately)'],
            passOptions: ['Green (Safe)'],
            critical: true,
            weight: 3,
          },
        ],
      },
    ],
  },
  {
    slug: 'scaffolding-height',
    name: 'Construction Scaffolding & Working at Height',
    standard: 'OSHA 1926.451 / EN 12811',
    category: 'Construction',
    description:
      'Pre-shift and weekly competent-person scaffold inspection covering foundation, decking, fall protection, access, and tagging.',
    sections: [
      {
        title: 'Foundation, Planks & Guardrails',
        items: [
          {
            prompt: 'Baseplates and mudsills rest on firm, level ground with no undermining or instability',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Working platforms are fully planked, secured against uplift, with gaps <= 25 mm',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Top rails, mid rails, and toeboards are fitted on all open sides above 2 m',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Scaffold ties/braces are connected to the structure per design and untampered',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
        ],
      },
      {
        title: 'Access, Tagging & Fall Arrest',
        items: [
          {
            prompt: 'Safe ladder/stair access is secured and extends >= 1 m above the landing',
            type: 'yesno',
            weight: 2,
          },
          {
            prompt: 'Green/Yellow/Red scaffold inspection tag is displayed and signed within 7 days',
            type: 'choice',
            options: ['Green (Safe for Use)', 'Yellow (Restrictions / Harness Required)', 'Red (Do Not Use)'],
            passOptions: ['Green (Safe for Use)'],
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Exclusion zone and overhead debris netting protect workers below',
            type: 'yesno',
            weight: 2,
          },
        ],
      },
    ],
  },
  {
    slug: 'haccp-hygiene',
    name: 'HACCP Food Safety & Hygiene Audit',
    standard: 'HACCP / ISO 22000',
    category: 'Food & Hygiene',
    description:
      'Daily and weekly food-handling inspection covering personal hygiene, allergen separation, cold-chain temperatures, and sanitation.',
    sections: [
      {
        title: 'Personal Hygiene & Cross-Contamination',
        items: [
          {
            prompt: 'Staff wear clean protective garments, hairnets, and follow handwashing protocols',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Raw, ready-to-eat, and allergen-containing ingredients are physically segregated and color-coded',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Food contact surfaces and utensils are sanitized and free from residue or damage',
            type: 'yesno',
            weight: 2,
          },
        ],
      },
      {
        title: 'Temperature Control & Pest Prevention',
        items: [
          {
            prompt: 'Chilled storage temperature (°C, must be <= 4°C)',
            type: 'number',
            maxValue: 4,
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Calibrated probe thermometers and daily CCP temperature logs are complete',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Doors, screens, and drains are sealed with zero evidence of pest activity',
            type: 'yesno',
            weight: 2,
          },
        ],
      },
    ],
  },
  {
    slug: 'electrical-pat',
    name: 'Electrical Panel & Portable Tool Safety (PAT / RCD)',
    standard: 'IEC 60364 / NFPA 70E',
    category: 'Electrical Safety',
    description:
      'Routine inspection of distribution boards, residual-current devices (RCD/GFCI), and portable electrical equipment in workshops and job sites.',
    sections: [
      {
        title: 'Distribution Panels & Arc-Flash Boundaries',
        items: [
          {
            prompt: 'Panel enclosures are intact, locked/latched, properly labeled, and free from missing blanks',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
          {
            prompt: 'Circuit directories are accurate and emergency disconnect switches are clearly marked',
            type: 'yesno',
            weight: 2,
          },
          {
            prompt: 'RCD / GFCI test button tripped within specification on sampled circuits',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
        ],
      },
      {
        title: 'Portable Tools & Leads',
        items: [
          {
            prompt: 'Portable power tools have current PAT inspection tags and intact double-insulation casings',
            type: 'yesno',
            weight: 2,
          },
          {
            prompt: 'Cables, strain reliefs, and plugs show no exposed conductors, tape splices, or crush damage',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
        ],
      },
    ],
  },
  {
    slug: 'bhp-workplace-pl',
    name: 'Kontrola BHP Stanowiska Pracy (EU / PL)',
    standard: 'EU 89/391 / BHP PL',
    category: 'BHP / EU',
    description:
      'Okresowa kontrola warunków bezpieczeństwa i higieny pracy na stanowisku produkcyjnym lub magazynowym zgodnie z wymaganiami BHP i dyrektywą 89/391/EWG.',
    sections: [
      {
        title: 'Organizacja Stanowiska i Ergonomia',
        items: [
          {
            prompt: 'Drogi komunikacyjne i transportowe są drożne, oznakowane i wolne od przeszkód',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Oświetlenie, wentylacja oraz porządek na stanowisku spełniają normy BHP',
            type: 'rating',
            minPass: 4,
            weight: 2,
          },
          {
            prompt: 'Maszyny i urządzenia posiadają sprawne osłony oraz wyłączniki awaryjne STOP',
            type: 'yesno',
            critical: true,
            weight: 4,
          },
        ],
      },
      {
        title: 'Dokumentacja, ŚOI i Pierwsza Pomoc',
        items: [
          {
            prompt: 'Na stanowisku dostępne są aktualne instrukcje BHP oraz karty charakterystyk substancji',
            type: 'yesno',
            weight: 2,
          },
          {
            prompt: 'Pracownicy stosują przydzielone środki ochrony indywidualnej (ŚOI) w dobrym stanie',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Apteczka pierwszej pomocy oraz gaśnice są oznakowane, kompletne i w terminie przeglądu',
            type: 'yesno',
            critical: true,
            weight: 3,
          },
          {
            prompt: 'Podpis osoby kontrolującej BHP',
            type: 'signature',
            weight: 0,
          },
        ],
      },
    ],
  },
]

export function findLibraryTemplate(slug: string): LibraryTemplate | undefined {
  return TEMPLATE_LIBRARY.find((entry) => entry.slug === slug)
}

/* ------------------------------------------------------------------ *
 * RFC-4180 CSV parser & template normaliser
 * ------------------------------------------------------------------ */

function detectDelimiter(headerLine: string): ',' | ';' | '\t' {
  // Count unquoted occurrences of candidate delimiters in the header row so
  // European Excel exports (which use `;`) import cleanly without user config.
  const counts: Record<',' | ';' | '\t', number> = { ',': 0, ';': 0, '\t': 0 }
  let inQuotes = false
  for (let i = 0; i < headerLine.length; i += 1) {
    const ch = headerLine[i]!
    if (ch === '"') inQuotes = !inQuotes
    else if (!inQuotes && (ch === ',' || ch === ';' || ch === '\t')) counts[ch] += 1
  }
  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) return ';'
  if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) return '\t'
  return ','
}

function parseCsvRows(input: string): string[][] {
  const cleaned = input.replace(/^\uFEFF/, '')
  const firstNewline = cleaned.search(/\r?\n/)
  const firstLine = firstNewline === -1 ? cleaned : cleaned.slice(0, firstNewline)
  const delimiter = detectDelimiter(firstLine)

  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          cell += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
      continue
    }

    if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      row.push(cell.trim())
      cell = ''
    } else if (ch === '\r') {
      if (cleaned[i + 1] === '\n') i += 1
      row.push(cell.trim())
      if (row.some((value) => value !== '')) rows.push(row)
      row = []
      cell = ''
    } else if (ch === '\n') {
      row.push(cell.trim())
      if (row.some((value) => value !== '')) rows.push(row)
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }
  row.push(cell.trim())
  if (row.some((value) => value !== '')) rows.push(row)
  return rows
}

function parseBooleanCell(raw: string | undefined, fallback: boolean): boolean {
  if (!raw) return fallback
  const value = raw.trim().toLowerCase()
  if (['true', 'yes', 'y', '1', 'tak', 'ja', 'si', 'sí'].includes(value)) return true
  if (['false', 'no', 'n', '0', 'nie', 'nein'].includes(value)) return false
  return fallback
}

function normaliseHeader(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, '')
}

export interface ParsedCsvTemplate {
  sections: LibraryTemplateSection[]
  itemCount: number
}

/**
 * Turns a spreadsheet CSV into template sections and questions.
 * Expected header columns (flexible aliases):
 *   section, prompt (or question), type, required, critical, weight,
 *   guidance (or notes), options (pipe-separated), pass_options, min_pass, max_value
 */
export function parseTemplateCsv(csvText: string): ParsedCsvTemplate {
  const rows = parseCsvRows(csvText)
  if (rows.length < 2) {
    throw new Error('CSV must include a header row and at least one question row')
  }

  const headers = rows[0]!.map(normaliseHeader)
  const col = (...names: string[]): number => headers.findIndex((h) => names.includes(h))

  const sectionIdx = col('section', 'group', 'area', 'category')
  const promptIdx = col('prompt', 'question', 'item', 'check', 'title', 'text')
  const typeIdx = col('type', 'questiontype', 'itemtype', 'responsetype')
  const requiredIdx = col('required', 'mandatory')
  const allowNaIdx = col('allowna', 'na')
  const criticalIdx = col('critical', 'failcritical', 'stopwork')
  const weightIdx = col('weight', 'points', 'score')
  const guidanceIdx = col('guidance', 'notes', 'description', 'help', 'instructions')
  const optionsIdx = col('options', 'choices', 'answers')
  const passOptionsIdx = col('passoptions', 'passingoptions', 'pass')
  const minPassIdx = col('minpass', 'minrating')
  const maxValueIdx = col('maxvalue', 'max')

  if (promptIdx === -1) {
    throw new Error('CSV header must include a "prompt" or "question" column')
  }

  const sectionOrder: string[] = []
  const bySection = new Map<string, LibraryTemplateItem[]>()
  let itemCount = 0

  for (let i = 1; i < rows.length; i += 1) {
    const line = rows[i]!
    const prompt = (line[promptIdx] ?? '').trim()
    if (!prompt) continue
    if (prompt.length < 3) {
      throw new Error(`Row ${i + 1}: question prompt must be at least 3 characters`)
    }
    if (prompt.length > 600) {
      throw new Error(`Row ${i + 1}: question prompt exceeds 600 characters`)
    }

    const sectionTitle = (sectionIdx >= 0 ? line[sectionIdx] : '')?.trim() || 'General'
    const rawType = (typeIdx >= 0 ? line[typeIdx] : '')?.trim().toLowerCase() || 'yesno'
    const type: ItemType = (ITEM_TYPES as readonly string[]).includes(rawType) ? (rawType as ItemType) : 'yesno'

    const parsedWeight = weightIdx >= 0 && line[weightIdx] ? Number(line[weightIdx]) : 1
    const weight = Number.isFinite(parsedWeight) ? Math.min(100, Math.max(0, Math.round(parsedWeight))) : 1

    const parsedMinPass = minPassIdx >= 0 && line[minPassIdx] ? Number(line[minPassIdx]) : null
    const minPass =
      type === 'rating' && parsedMinPass !== null && Number.isFinite(parsedMinPass)
        ? Math.min(5, Math.max(1, Math.round(parsedMinPass)))
        : null

    const parsedMaxValue = maxValueIdx >= 0 && line[maxValueIdx] ? Number(line[maxValueIdx]) : null
    const maxValue = type === 'number' && parsedMaxValue !== null && Number.isFinite(parsedMaxValue) ? parsedMaxValue : null

    const rawOptions = optionsIdx >= 0 ? (line[optionsIdx] ?? '') : ''
    const options =
      type === 'choice' && rawOptions
        ? rawOptions
            .split('|')
            .map((entry) => entry.trim())
            .filter(Boolean)
            .slice(0, 20)
        : null

    const rawPassOptions = passOptionsIdx >= 0 ? (line[passOptionsIdx] ?? '') : ''
    const passOptions =
      type === 'choice' && options && rawPassOptions
        ? rawPassOptions
            .split('|')
            .map((entry) => entry.trim())
            .filter((entry) => options.includes(entry))
        : null

    const item: LibraryTemplateItem = {
      prompt,
      guidance: guidanceIdx >= 0 && line[guidanceIdx] ? line[guidanceIdx]!.slice(0, 1200) : undefined,
      type,
      required: parseBooleanCell(requiredIdx >= 0 ? line[requiredIdx] : undefined, true),
      allowNa: parseBooleanCell(allowNaIdx >= 0 ? line[allowNaIdx] : undefined, true),
      weight,
      critical: parseBooleanCell(criticalIdx >= 0 ? line[criticalIdx] : undefined, false),
      minPass,
      maxValue,
      options,
      passOptions,
    }

    if (!bySection.has(sectionTitle)) {
      sectionOrder.push(sectionTitle)
      bySection.set(sectionTitle, [])
    }
    bySection.get(sectionTitle)!.push(item)
    itemCount += 1
    if (itemCount > 400) {
      throw new Error('CSV import is capped at 400 questions per template')
    }
  }

  if (itemCount === 0) {
    throw new Error('No valid question rows found in the CSV')
  }

  const sections: LibraryTemplateSection[] = sectionOrder.map((title) => ({
    title: title.slice(0, 160),
    items: bySection.get(title)!,
  }))

  return { sections, itemCount }
}
