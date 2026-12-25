import { Hono } from 'hono'
import { z } from 'zod'
import { and, asc, count, desc, eq, inArray } from 'drizzle-orm'
import { db } from '../db/client'
import { ITEM_TYPES, inspections, templateItems, templateSections, templates, users } from '../db/schema'
import { badRequest, conflict, notFound, validate } from '../lib/errors'
import { record } from '../lib/audit'
import { newId, randomToken } from '../lib/ids'
import { boolParam, requestOrigin } from '../lib/request'
import { serializeTemplateSummary } from '../lib/serialize'
import { TEMPLATE_LIBRARY, findLibraryTemplate, parseTemplateCsv } from '../lib/template-library'
import { requireAuth, requirePermission, requireRole } from '../middleware/auth'
import type { AppEnv } from '../types'
import type { InspectionSnapshot, SnapshotItem } from '../db/schema'

const routes = new Hono<AppEnv>()
routes.use('*', requireAuth)

const itemSchema = z.object({
  id: z.string().trim().min(4).max(40).optional(),
  prompt: z.string().trim().min(3, 'Every item needs a question').max(600),
  guidance: z.string().trim().max(1200).nullish(),
  type: z.enum(ITEM_TYPES).default('yesno'),
  required: z.boolean().default(true),
  allowNa: z.boolean().default(true),
  weight: z.number().int().min(0).max(100).default(1),
  critical: z.boolean().default(false),
  minPass: z.number().int().min(1).max(5).nullish(),
  maxValue: z.number().nullish(),
  options: z.array(z.string().trim().min(1).max(120)).max(20).nullish(),
  passOptions: z.array(z.string().trim().min(1).max(120)).max(20).nullish(),
})

const sectionSchema = z.object({
  id: z.string().trim().min(4).max(40).optional(),
  title: z.string().trim().min(2, 'Section needs a title').max(160),
  description: z.string().trim().max(600).nullish(),
  items: z.array(itemSchema).max(200),
})

const templateSchema = z.object({
  name: z.string().trim().min(3, 'Give the template a name').max(140),
  description: z.string().trim().max(1000).nullish(),
  category: z.string().trim().max(80).nullish(),
  sections: z.array(sectionSchema).min(1, 'Add at least one section'),
})

const patchSchema = templateSchema.partial().extend({ isArchived: z.boolean().optional() })

/* ------------------------------------------------------------------ */

routes.get('/', requirePermission('template:read'), async (c) => {
  const orgId = c.get('org').id
  const includeArchived = boolParam(c.req.query('includeArchived'))

  const rows = await db
    .select({ template: templates, authorName: users.name })
    .from(templates)
    .leftJoin(users, eq(templates.createdBy, users.id))
    .where(and(eq(templates.orgId, orgId), includeArchived ? undefined : eq(templates.isArchived, false)))
    .orderBy(desc(templates.updatedAt))

  return c.json({
    templates: rows.map((row) => serializeTemplateSummary(row.template, { createdByName: row.authorName })),
  })
})

/** Curated, standards-aligned starter checklists (ISO 45001, OSHA, LOTO, HACCP, BHP). */
routes.get('/library', requirePermission('template:read'), (c) => {
  return c.json({
    templates: TEMPLATE_LIBRARY.map((entry) => ({
      slug: entry.slug,
      name: entry.name,
      standard: entry.standard,
      category: entry.category,
      description: entry.description,
      sectionCount: entry.sections.length,
      itemCount: entry.sections.reduce((total, section) => total + section.items.length, 0),
      criticalCount: entry.sections.reduce(
        (total, section) => total + section.items.filter((item) => item.critical).length,
        0,
      ),
      sections: entry.sections.map((section) => ({
        title: section.title,
        itemCount: section.items.length,
      })),
    })),
  })
})

routes.post('/library/:slug/install', requirePermission('template:manage'), async (c) => {
  const slug = c.req.param('slug')
  const preset = findLibraryTemplate(slug)
  if (!preset) throw notFound('Library template not found')

  const actor = c.get('user')
  const orgId = c.get('org').id
  const now = new Date()
  const templateId = newId('tpl')

  await db.transaction(async (tx) => {
    await tx.insert(templates).values({
      id: templateId,
      name: preset.name,
      description: preset.description,
      category: preset.category,
      version: 1,
      isArchived: false,
      orgId,
      itemCount: preset.sections.reduce((total, section) => total + section.items.length, 0),
      criticalCount: preset.sections.reduce(
        (total, section) => total + section.items.filter((item) => item.critical).length,
        0,
      ),
      qrToken: randomToken(12),
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    })

    for (const [sectionIndex, section] of preset.sections.entries()) {
      const sectionId = newId('sec')
      await tx.insert(templateSections).values({
        id: sectionId,
        templateId,
        title: section.title,
        description: section.description ?? null,
        order: sectionIndex,
      })
      for (const [itemIndex, item] of section.items.entries()) {
        await tx.insert(templateItems).values({
          id: newId('itm'),
          sectionId,
          prompt: item.prompt,
          guidance: item.guidance ?? null,
          type: item.type,
          required: item.required ?? true,
          allowNa: item.allowNa ?? true,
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
  })

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'template.installed',
    entity: 'template',
    entityId: templateId,
    summary: `${actor.name} installed library template “${preset.name}” (${preset.standard})`,
    meta: { librarySlug: preset.slug, standard: preset.standard },
  })

  return c.json({ id: templateId, name: preset.name }, 201)
})

const csvImportSchema = z.object({
  name: z.string().trim().min(3, 'Give the imported template a name').max(140),
  category: z.string().trim().max(80).nullish(),
  description: z.string().trim().max(1000).nullish(),
  csv: z.string().min(5, 'Paste or upload a CSV checklist').max(500_000),
})

routes.post('/import/csv', requirePermission('template:manage'), async (c) => {
  const body = validate(csvImportSchema, await c.req.json())
  const actor = c.get('user')
  const orgId = c.get('org').id

  let parsed: ReturnType<typeof parseTemplateCsv>
  try {
    parsed = parseTemplateCsv(body.csv)
  } catch (error) {
    throw badRequest(error instanceof Error ? error.message : 'Could not parse CSV checklist')
  }

  const now = new Date()
  const templateId = newId('tpl')
  const criticalCount = parsed.sections.reduce(
    (total, section) => total + section.items.filter((item) => item.critical).length,
    0,
  )

  await db.transaction(async (tx) => {
    await tx.insert(templates).values({
      id: templateId,
      name: body.name,
      description: body.description ?? null,
      category: body.category ?? null,
      version: 1,
      isArchived: false,
      orgId,
      itemCount: parsed.itemCount,
      criticalCount,
      qrToken: randomToken(12),
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    })

    for (const [sectionIndex, section] of parsed.sections.entries()) {
      const sectionId = newId('sec')
      await tx.insert(templateSections).values({
        id: sectionId,
        templateId,
        title: section.title,
        description: section.description ?? null,
        order: sectionIndex,
      })
      for (const [itemIndex, item] of section.items.entries()) {
        await tx.insert(templateItems).values({
          id: newId('itm'),
          sectionId,
          prompt: item.prompt,
          guidance: item.guidance ?? null,
          type: item.type,
          required: item.required ?? true,
          allowNa: item.allowNa ?? true,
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
  })

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'template.imported',
    entity: 'template',
    entityId: templateId,
    summary: `${actor.name} imported CSV template “${body.name}” (${parsed.itemCount} questions)`,
    meta: { sections: parsed.sections.length, items: parsed.itemCount },
  })

  return c.json(
    {
      id: templateId,
      name: body.name,
      sectionCount: parsed.sections.length,
      itemCount: parsed.itemCount,
    },
    201,
  )
})

routes.get('/:id', requirePermission('template:read'), async (c) => {
  const id = c.req.param('id')
  const orgId = c.get('org').id
  const [row] = await db
    .select({ template: templates, authorName: users.name })
    .from(templates)
    .leftJoin(users, eq(templates.createdBy, users.id))
    .where(and(eq(templates.id, id), eq(templates.orgId, orgId)))
    .limit(1)
  if (!row) throw notFound('Template not found')

  const sections = await db
    .select()
    .from(templateSections)
    .where(eq(templateSections.templateId, id))
    .orderBy(asc(templateSections.order))

  const sectionIds = sections.map((section) => section.id)
  const items = sectionIds.length
    ? await db
        .select()
        .from(templateItems)
        .where(inArray(templateItems.sectionId, sectionIds))
        .orderBy(asc(templateItems.order))
    : []

  return c.json({
    template: serializeTemplateSummary(row.template, { createdByName: row.authorName }),
    sections: sections.map((section) => ({
      id: section.id,
      title: section.title,
      description: section.description,
      order: section.order,
      items: items
        .filter((item) => item.sectionId === section.id)
        .map((item) => ({
          id: item.id,
          sectionId: item.sectionId,
          prompt: item.prompt,
          guidance: item.guidance,
          type: item.type,
          required: item.required,
          allowNa: item.allowNa,
          weight: item.weight,
          critical: item.critical,
          minPass: item.minPass,
          maxValue: item.maxValue,
          options: item.options ?? null,
          passOptions: item.passOptions ?? null,
          order: item.order,
        })),
    })),
  })
})

/**
 * Template content as the immutable snapshot embedded in new inspections.
 * `orgId` scopes the lookup: a template from another instance is simply not
 * found, so a stale id can never leak foreign questions into an inspection.
 */
async function buildSnapshot(templateId: string, orgId?: string | null): Promise<InspectionSnapshot> {
  const [template] = await db
    .select()
    .from(templates)
    .where(orgId ? and(eq(templates.id, templateId), eq(templates.orgId, orgId)) : eq(templates.id, templateId))
    .limit(1)
  if (!template) throw notFound('Template not found')

  const sections = await db
    .select()
    .from(templateSections)
    .where(eq(templateSections.templateId, templateId))
    .orderBy(asc(templateSections.order))

  const sectionIds = sections.map((section) => section.id)
  const items = sectionIds.length
    ? await db
        .select()
        .from(templateItems)
        .where(inArray(templateItems.sectionId, sectionIds))
        .orderBy(asc(templateItems.order))
    : []

  return {
    templateId: template.id,
    templateName: template.name,
    templateVersion: template.version,
    category: template.category,
    sections: sections.map((section) => ({
      id: section.id,
      title: section.title,
      description: section.description,
      items: items
        .filter((item) => item.sectionId === section.id)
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
        ),
    })),
  }
}

export const loadTemplateSnapshot = buildSnapshot

routes.post('/', requirePermission('template:manage'), async (c) => {
  const body = validate(templateSchema, await c.req.json())
  const actor = c.get('user')
  const orgId = c.get('org').id
  const now = new Date()

  const templateId = newId('tpl')
  await db.transaction(async (tx) => {
    await tx.insert(templates).values({
      id: templateId,
      name: body.name,
      description: body.description ?? null,
      category: body.category ?? null,
      version: 1,
      isArchived: false,
      orgId,
      itemCount: body.sections.reduce((total, section) => total + section.items.length, 0),
      criticalCount: body.sections.reduce(
        (total, section) => total + section.items.filter((item) => item.critical).length,
        0,
      ),
      qrToken: randomToken(12),
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    })

    for (const [sectionIndex, section] of body.sections.entries()) {
      const sectionId = newId('sec')
      await tx.insert(templateSections).values({
        id: sectionId,
        templateId,
        title: section.title,
        description: section.description ?? null,
        order: sectionIndex,
      })
      for (const [itemIndex, item] of section.items.entries()) {
        await tx.insert(templateItems).values({
          // Always mint a fresh server-side PK so a caller cannot collide with
          // or probe another tenant's template item IDs.
          id: newId('itm'),
          sectionId,
          prompt: item.prompt,
          guidance: item.guidance ?? null,
          type: item.type,
          required: item.required,
          allowNa: item.allowNa,
          weight: item.weight,
          critical: item.critical,
          minPass: item.minPass ?? null,
          maxValue: item.maxValue ?? null,
          options: item.options ?? null,
          passOptions: item.passOptions ?? null,
          order: itemIndex,
        })
      }
    }
  })

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'template.created',
    entity: 'template',
    entityId: templateId,
    summary: `${actor.name} created template “${body.name}”`,
    meta: { sections: body.sections.length },
  })

  return c.json({ id: templateId }, 201)
})

routes.put('/:id', requirePermission('template:manage'), async (c) => {
  const id = c.req.param('id')
  const orgId = c.get('org').id
  const body = validate(templateSchema, await c.req.json())
  const actor = c.get('user')

  const [existing] = await db
    .select()
    .from(templates)
    .where(and(eq(templates.id, id), eq(templates.orgId, orgId)))
    .limit(1)
  if (!existing) throw notFound('Template not found')

  const [usage] = await db
    .select({ value: count(inspections.id) })
    .from(inspections)
    .where(and(eq(inspections.templateId, id), eq(inspections.orgId, orgId)))
  const timesUsed = usage?.value ?? 0

  // Editing bumps the version; existing inspections keep their own snapshot.
  const version = timesUsed > 0 ? existing.version + 1 : existing.version

  await db.transaction(async (tx) => {
    await tx
      .update(templates)
      .set({
        name: body.name,
        description: body.description ?? null,
        category: body.category ?? null,
        version,
        itemCount: body.sections.reduce((total, section) => total + section.items.length, 0),
        criticalCount: body.sections.reduce(
          (total, section) => total + section.items.filter((item) => item.critical).length,
          0,
        ),
        updatedAt: new Date(),
      })
      .where(and(eq(templates.id, id), eq(templates.orgId, orgId)))

    await tx.delete(templateSections).where(eq(templateSections.templateId, id))

    for (const [sectionIndex, section] of body.sections.entries()) {
      const sectionId = newId('sec')
      await tx.insert(templateSections).values({
        id: sectionId,
        templateId: id,
        title: section.title,
        description: section.description ?? null,
        order: sectionIndex,
      })
      for (const [itemIndex, item] of section.items.entries()) {
        await tx.insert(templateItems).values({
          id: newId('itm'),
          sectionId,
          prompt: item.prompt,
          guidance: item.guidance ?? null,
          type: item.type,
          required: item.required,
          allowNa: item.allowNa,
          weight: item.weight,
          critical: item.critical,
          minPass: item.minPass ?? null,
          maxValue: item.maxValue ?? null,
          options: item.options ?? null,
          passOptions: item.passOptions ?? null,
          order: itemIndex,
        })
      }
    }
  })

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'template.updated',
    entity: 'template',
    entityId: id,
    summary: `${actor.name} updated template “${body.name}”${version > existing.version ? ` (v${version})` : ''}`,
    meta: { version },
  })

  return c.json({ ok: true, version })
})

routes.patch('/:id', requirePermission('template:manage'), async (c) => {
  const id = c.req.param('id')
  const orgId = c.get('org').id
  const body = validate(patchSchema, await c.req.json())
  const actor = c.get('user')

  const [existing] = await db
    .select()
    .from(templates)
    .where(and(eq(templates.id, id), eq(templates.orgId, orgId)))
    .limit(1)
  if (!existing) throw notFound('Template not found')

  const patch: Record<string, unknown> = { updatedAt: new Date() }
  for (const key of ['name', 'description', 'category', 'isArchived'] as const) {
    if (body[key] !== undefined) patch[key] = body[key] ?? null
  }
  await db.update(templates).set(patch).where(and(eq(templates.id, id), eq(templates.orgId, orgId)))

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: body.isArchived ? 'template.archived' : 'template.updated',
    entity: 'template',
    entityId: id,
    summary: `${actor.name} ${body.isArchived ? 'archived' : 'updated'} template “${existing.name}”`,
  })

  const [updated] = await db
    .select()
    .from(templates)
    .where(and(eq(templates.id, id), eq(templates.orgId, orgId)))
    .limit(1)
  return c.json({ template: serializeTemplateSummary(updated!) })
})

routes.post('/:id/duplicate', requirePermission('template:manage'), async (c) => {
  const id = c.req.param('id')
  const orgId = c.get('org').id
  const actor = c.get('user')

  const [source] = await db
    .select()
    .from(templates)
    .where(and(eq(templates.id, id), eq(templates.orgId, orgId)))
    .limit(1)
  if (!source) throw notFound('Template not found')

  const copyId = newId('tpl')
  const now = new Date()
  const sections = await db
    .select()
    .from(templateSections)
    .where(eq(templateSections.templateId, id))
    .orderBy(asc(templateSections.order))
  const items = sections.length
    ? await db
        .select()
        .from(templateItems)
        .where(inArray(templateItems.sectionId, sections.map((section) => section.id)))
    : []

  await db.transaction(async (tx) => {
    await tx.insert(templates).values({
      id: copyId,
      name: `${source.name} (copy)`,
      description: source.description,
      category: source.category,
      version: 1,
      isArchived: false,
      orgId,
      itemCount: source.itemCount,
      criticalCount: source.criticalCount,
      qrToken: randomToken(12),
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    })

    for (const section of sections) {
      const sectionId = newId('sec')
      await tx.insert(templateSections).values({
        id: sectionId,
        templateId: copyId,
        title: section.title,
        description: section.description,
        order: section.order,
      })
      for (const item of items.filter((candidate) => candidate.sectionId === section.id)) {
        await tx.insert(templateItems).values({
          id: newId('itm'),
          sectionId,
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
          order: item.order,
        })
      }
    }
  })

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'template.duplicated',
    entity: 'template',
    entityId: copyId,
    summary: `${actor.name} duplicated template “${source.name}”`,
  })

  return c.json({ id: copyId, name: `${source.name} (copy)` }, 201)
})

routes.get('/:id/qr', requirePermission('template:read'), async (c) => {
  const orgId = c.get('org').id
  const [row] = await db
    .select()
    .from(templates)
    .where(and(eq(templates.id, c.req.param('id')), eq(templates.orgId, orgId)))
    .limit(1)
  if (!row) throw notFound('Template not found')

  const token = row.qrToken ?? randomToken(12)
  if (!row.qrToken) {
    await db.update(templates).set({ qrToken: token }).where(and(eq(templates.id, row.id), eq(templates.orgId, orgId)))
  }

  const origin = requestOrigin(c)
  return c.json({
    token,
    url: `${origin}/?template=${token}`,
    template: { id: row.id, name: row.name, itemCount: row.itemCount },
  })
})

/** Templates never referenced by an inspection are safe to hard-delete. */
routes.delete('/:id', requireRole('admin'), async (c) => {
  const id = c.req.param('id')
  const orgId = c.get('org').id
  const actor = c.get('user')
  const [existing] = await db
    .select()
    .from(templates)
    .where(and(eq(templates.id, id), eq(templates.orgId, orgId)))
    .limit(1)
  if (!existing) throw notFound('Template not found')

  const [usage] = await db
    .select({ value: count(inspections.id) })
    .from(inspections)
    .where(and(eq(inspections.templateId, id), eq(inspections.orgId, orgId)))
  if ((usage?.value ?? 0) > 0) {
    throw conflict('This template has been used — archive it instead of deleting')
  }

  await db.delete(templates).where(and(eq(templates.id, id), eq(templates.orgId, orgId)))
  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'template.deleted',
    entity: 'template',
    entityId: id,
    summary: `${actor.name} deleted template “${existing.name}”`,
  })
  return c.json({ ok: true })
})

export default routes
