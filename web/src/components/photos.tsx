import { useRef, useState } from 'react'
import { uploadPhoto } from '../lib/api'
import { withTenantQuery } from '../lib/tenant'
import { formatBytes } from '../lib/format'
import { Button, cn, useToast } from './ui'
import { useI18n } from '../lib/i18n'

/**
 * Compresses photos in the browser before upload. A modern phone camera makes
 * 4–8 MB files; field uploads over site wifi need far less than that.
 */
async function compress(file: File, maxEdge = 1600, quality = 0.75): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file

  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
    const width = Math.round(bitmap.width * scale)
    const height = Math.round(bitmap.height * scale)

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return file
    context.drawImage(bitmap, 0, 0, width, height)
    bitmap.close?.()

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    return blob && blob.size < file.size ? blob : file
  } catch {
    return file
  }
}

export function PhotoUploader({
  photoIds,
  onChange,
  entity = 'general',
  label,
  max = 6,
  className,
}: {
  photoIds: string[]
  onChange: (photoIds: string[]) => void
  entity?: 'answer' | 'issue' | 'inspection' | 'general'
  label?: string
  max?: number
  className?: string
}) {
  const { t } = useI18n()
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const toast = useToast()

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const room = max - photoIds.length
    if (room <= 0) {
      toast.push(`Maximum ${max} photos`, 'error')
      return
    }

    setBusy(true)
    const uploaded: string[] = []
    try {
      for (const file of [...files].slice(0, room)) {
        const compressed = await compress(file)
        const upload = await uploadPhoto(
          new File([compressed], file.name, { type: compressed.type || file.type }),
          entity,
        )
        uploaded.push(upload.id)
      }
      onChange([...photoIds, ...uploaded])
    } catch (error) {
      toast.push(error instanceof Error ? error.message : t('photos.uploadError'), 'error')
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <div className={className}>
      <div className="flex flex-wrap items-center gap-2">
        {photoIds.map((id) => (
          <div key={id} className="group relative">
            <img
              src={withTenantQuery(`/api/files/${id}`)}
              alt={t('photos.evidence')}
              loading="lazy"
              className="size-16 rounded-lg border border-edge object-cover"
            />
            <button
              type="button"
              onClick={() => onChange(photoIds.filter((photoId) => photoId !== id))}
              className="absolute -end-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full border border-edge bg-canvas text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:text-rose-300"
              aria-label={t('photos.remove')}
            >
              <svg viewBox="0 0 20 20" className="size-3" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        ))}

        {photoIds.length < max ? (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
            className={cn(
              'flex size-16 items-center justify-center rounded-lg border border-dashed border-edge text-faint transition-colors',
              'hover:border-brand hover:text-brand disabled:opacity-50',
            )}
          >
            {busy ? (
              <svg viewBox="0 0 24 24" className="size-4 animate-spin" fill="none" stroke="currentColor">
                <circle cx="12" cy="12" r="9" strokeOpacity="0.25" strokeWidth="3" />
                <path d="M21 12a9 9 0 0 1-9 9" strokeWidth="3" strokeLinecap="round" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.7">
                <path d="M12 5v14M5 12h14" strokeLinecap="round" />
              </svg>
            )}
          </button>
        ) : null}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        className="hidden"
        onChange={(event) => void handleFiles(event.target.files)}
      />

      {photoIds.length === 0 ? (
        <p className="mt-1.5 text-[11px] text-faint">
          {t('photos.compressedHint', { label: label ?? t('photos.addPhoto') })}
        </p>
      ) : null}
    </div>
  )
}

export function PhotoGallery({ photoIds, size = 'md' }: { photoIds: string[]; size?: 'sm' | 'md' }) {
  const { t } = useI18n()
  const [preview, setPreview] = useState<string | null>(null)
  if (photoIds.length === 0) return null

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {photoIds.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => setPreview(id)}
            className="overflow-hidden rounded-lg border border-edge transition-opacity hover:opacity-80"
          >
            <img
              src={withTenantQuery(`/api/files/${id}`)}
              alt={t('photos.evidence')}
              loading="lazy"
              className={size === 'sm' ? 'size-12 object-cover' : 'size-20 object-cover'}
            />
          </button>
        ))}
      </div>

      {preview ? (
        <div
          className="fixed inset-0 z-100 flex items-center justify-center bg-canvas/90 p-4 backdrop-blur"
          onClick={() => setPreview(null)}
        >
          <img src={withTenantQuery(`/api/files/${preview}`)} alt={t('photos.evidence')} className="max-h-full max-w-full rounded-xl" />
        </div>
      ) : null}
    </>
  )
}
