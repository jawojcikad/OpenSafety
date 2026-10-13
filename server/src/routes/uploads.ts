import { Hono } from 'hono'
import { z } from 'zod'
import { and, eq, sql } from 'drizzle-orm'
import { db } from '../db/client'
import { uploads } from '../db/schema'
import { badRequest } from '../lib/errors'
import { newId } from '../lib/ids'
import { env } from '../env'
import { requireAuth } from '../middleware/auth'
import { record } from '../lib/audit'
import type { AppEnv } from '../types'

const uploadsRoutes = new Hono<AppEnv>()

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
}

/** Files are stored under `<shard>/<id>.<ext>`; delivery rebuilds the path. */
export const extensionForMime = (mime: string): string | undefined => EXTENSIONS[mime]

const uploadMeta = z.object({
  /** Optional context so uploads can be listed back per inspection/issue. */
  entity: z.enum(['answer', 'issue', 'inspection', 'general']).default('general'),
})

/**
 * Multipart upload. The client compresses photos before sending, so the raw
 * size limit is generous; files are content-addressed by our own random id.
 */
uploadsRoutes.post('/', requireAuth, async (c) => {
  const actor = c.get('user')
  const orgId = c.get('org').id
  const form = await c.req.formData().catch(() => null)
  if (!form) throw badRequest('Expected a multipart/form-data body')

  const file = form.get('file')
  if (!(file instanceof File)) throw badRequest('Attach a file in the “file” field')
  if (file.size === 0) throw badRequest('That file is empty')
  if (file.size > env.maxUploadBytes) {
    throw badRequest(`File is too large (max ${Math.round(env.maxUploadBytes / 1024 / 1024)} MB)`)
  }

  const extension = EXTENSIONS[file.type]
  if (!extension) throw badRequest(`Unsupported file type: ${file.type || 'unknown'}`)

  const id = newId('upl')
  const relativePath = `${id.slice(4, 8)}/${id}.${extension}`
  const absolute = `${env.uploadDir}/${relativePath}`

  const bytes = Buffer.from(await file.arrayBuffer())
  await Bun.write(absolute, bytes, { createPath: true })

  const row = {
    id,
    filename: file.name?.slice(0, 200) ?? `${id}.${extension}`,
    mime: file.type,
    size: file.size,
    createdBy: actor.id,
    orgId,
    createdAt: new Date(),
  }
  await db.insert(uploads).values(row)

  const meta = uploadMeta.safeParse({ entity: form.get('entity') ?? 'general' })
  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'upload.created',
    entity: 'upload',
    entityId: id,
    summary: `${actor.name} uploaded ${row.filename}`,
    meta: { size: row.size, entity: meta.success ? meta.data.entity : 'general' },
  })

  return c.json({
    upload: { id: row.id, filename: row.filename, mime: row.mime, size: row.size, url: `/api/files/${id}` },
  }, 201)
})

uploadsRoutes.get('/', requireAuth, async (c) => {
  const orgId = c.get('org').id
  const rows = await db
    .select()
    .from(uploads)
    .where(and(eq(uploads.orgId, orgId), eq(uploads.createdBy, c.get('user').id)))
    .orderBy(sql`${uploads.createdAt} desc`)
    .limit(60)
  return c.json({
    uploads: rows.map((row) => ({
      id: row.id,
      filename: row.filename,
      mime: row.mime,
      size: row.size,
      url: `/api/files/${row.id}`,
      createdAt: row.createdAt.toISOString(),
    })),
  })
})

export default uploadsRoutes
