import { Hono } from 'hono'
import { z } from 'zod'
import { and, eq, sql } from 'drizzle-orm'
import { db } from '../db/client'
import { uploads } from '../db/schema'
import { badRequest, conflict, forbidden } from '../lib/errors'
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

/** Verifies leading magic bytes match the claimed MIME type. */
function matchesMagicBytes(mime: string, bytes: Buffer): boolean {
  if (bytes.length < 4) return false
  switch (mime) {
    case 'image/jpeg':
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    case 'image/png':
      return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    case 'image/gif':
      return bytes.subarray(0, 4).toString('ascii') === 'GIF8'
    case 'image/webp':
      return bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
    case 'image/heic':
      return bytes.length >= 12 && bytes.subarray(4, 8).toString('ascii') === 'ftyp'
    case 'application/pdf':
      return bytes.subarray(0, 5).toString('ascii') === '%PDF-'
    default:
      return false
  }
}

/**
 * Multipart upload. The client compresses photos before sending, so the raw
 * size limit is generous; files are content-addressed by our own random id.
 */
uploadsRoutes.post('/', requireAuth, async (c) => {
  const actor = c.get('user')
  const org = c.get('org')
  const orgId = org.id
  const canUpload =
    actor.permissions.includes('*') ||
    actor.permissions.includes('inspection:run') ||
    actor.permissions.includes('issue:create') ||
    actor.permissions.includes('org:branding')
  if (!canUpload) throw forbidden('You do not have permission to upload files')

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

  const bytes = Buffer.from(await file.arrayBuffer())
  if (!matchesMagicBytes(file.type, bytes)) {
    throw badRequest('File contents do not match its declared type')
  }

  if (org.limits.storageMb > 0 && !actor.isPlatformAdmin) {
    const [{ value: usedBytes } = { value: 0 }] = await db
      .select({ value: sql<number>`coalesce(sum(${uploads.size}), 0)` })
      .from(uploads)
      .where(eq(uploads.orgId, orgId))
    if ((usedBytes ?? 0) + bytes.length > org.limits.storageMb * 1024 * 1024) {
      throw conflict(`Storage limit reached (${org.limits.storageMb} MB) — upgrade the plan to upload more files`)
    }
  }

  const id = newId('upl')
  const relativePath = `${id.slice(4, 8)}/${id}.${extension}`
  const absolute = `${env.uploadDir}/${relativePath}`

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
