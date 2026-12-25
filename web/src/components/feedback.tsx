import type { ReactNode } from 'react'
import { translate } from '../lib/i18n'
import { Button, cn } from './ui'

/**
 * Inline error notice for a panel.
 *
 * Every admin panel renders the server's own message — the API already explains
 * "Seat limit reached (25) — upgrade the plan to invite more people" or "That
 * code is not valid", and replacing that with a generic apology would throw away
 * the only useful part of a failure.
 */
export function ErrorNotice({
  message,
  onRetry,
  retryLabel,
  className,
}: {
  message: string
  onRetry?: () => void
  retryLabel?: string
  className?: string
}) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-start gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 sm:flex-row sm:items-center',
        className,
      )}
    >
      <span className="mt-0.5 size-1.5 shrink-0 self-center rounded-full bg-rose-400 sm:self-auto" />
      <p className="flex-1 text-sm text-rose-100">{message}</p>
      {onRetry ? (
        <Button size="sm" onClick={onRetry}>
          {retryLabel ?? translate('common.tryAgain')}
        </Button>
      ) : null}
    </div>
  )
}

/**
 * A one-shot warning for values the server will never hand back — a TOTP
 * secret, a set of recovery codes, a freshly minted `fw_pat_…`. Closing the
 * panel is what loses them, and the copy says so before the user does.
 */
export function ShowOnceBanner({ title, children, className }: { title: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn('rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3', className)}>
      <p className="text-sm font-semibold text-amber-200">{title}</p>
      {children ? <div className="mt-1 text-xs leading-relaxed text-amber-100/80">{children}</div> : null}
    </div>
  )
}
