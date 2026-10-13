import { useCallback, useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { Modal, Button, cn } from './ui'
import { translate } from '../lib/i18n'

/** Renders a QR code as an inline SVG — crisp at any size, print friendly. */
export function QrCode({
  value,
  size = 168,
  className,
  level = 'M',
  background = '#ffffff',
  foreground = '#0b1220',
}: {
  value: string
  size?: number
  className?: string
  level?: 'L' | 'M' | 'Q' | 'H'
  background?: string
  foreground?: string
}) {
  const [svg, setSvg] = useState<string | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    void QRCode.toString(value, {
      type: 'svg',
      errorCorrectionLevel: level,
      margin: 1,
      width: size,
      color: { dark: foreground, light: background },
    })
      .then((result) => {
        if (!cancelled) setSvg(result)
      })
      .catch(() => {
        if (!cancelled) setError(true)
      })
    return () => {
      cancelled = true
    }
  }, [value, size, level, background, foreground])

  if (error) {
    return (
      <div
        className={cn('flex items-center justify-center rounded-lg border border-edge text-[10px] text-faint', className)}
        style={{ width: size, height: size }}
      >
        QR unavailable
      </div>
    )
  }

  return (
    <div
      className={cn('rounded-lg bg-white p-1', className)}
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
    />
  )
}

/** A printable asset label with the QR code and its human-readable payload. */
export function QrLabel({
  value,
  title,
  subtitle,
  size = 150,
  onClose,
}: {
  value: string
  title: string
  subtitle?: string
  size?: number
  onClose?: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)

  return (
    <Modal
      open
      onClose={onClose ?? (() => {})}
      title={translate('qr.title')}
      description={translate('qr.description')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {translate('common.close')}
          </Button>
          <Button variant="primary" onClick={() => window.print()}>
            {translate('qr.printLabel')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col items-center gap-3 py-2">
        <div ref={ref} className="print-block flex flex-col items-center gap-2 rounded-xl border border-edge bg-white p-5">
          <p className="text-xs font-bold tracking-[0.2em] text-[#0b1220] uppercase">OpenSafety</p>
          <QrCode value={value} size={size} />
          <p className="max-w-[240px] text-center text-sm font-semibold text-[#0b1220]">{title}</p>
          {subtitle ? <p className="text-xs text-[#4a5a75]">{subtitle}</p> : null}
          <p className="max-w-[260px] break-all text-center font-mono text-[9px] text-[#7a8aa5]">{value}</p>
        </div>
        <p className="text-center text-xs text-muted">
          {translate('qr.batchHint')}
        </p>
      </div>
    </Modal>
  )
}

/** Small helper for pages that need to fetch a QR target lazily. */
export function useQrTarget<T>(loader: () => Promise<T>, deps: unknown[]): {
  data: T | null
  loading: boolean
  reload: () => void
} {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const loaderRef = useRef(loader)
  loaderRef.current = loader

  const reload = useCallback(() => {
    setLoading(true)
    void loaderRef.current()
      .then(setData)
      .catch(() => setData(null))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return { data, loading, reload }
}
