import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ApiError } from '../lib/api'
import { useSession } from '../lib/session'
import { useI18n } from '../lib/i18n'
import { roleLabel } from '../lib/format'
import { Button, Card, Field, Input, useToast } from '../components/ui'
import { LanguageSwitcher } from '../components/language-switcher'

/** The role is the server's enum; only the rendered label is translated. */
const DEMO_ACCOUNTS = [
  { email: 'anna@opensafety.dev', role: 'admin', detailKey: 'login.detailAdmin' },
  { email: 'marek@opensafety.dev', role: 'manager', detailKey: 'login.detailManager' },
  { email: 'piotr@opensafety.dev', role: 'inspector', detailKey: 'login.detailInspector' },
] as const
const DEMO_PASSWORD = 'safety2026'

export default function LoginPage() {
  const { login, needsBootstrap } = useSession()
  const navigate = useNavigate()
  const location = useLocation()
  const toast = useToast()
  const { t } = useI18n()

  const [email, setEmail] = useState(needsBootstrap ? '' : 'anna@opensafety.dev')
  const [password, setPassword] = useState(needsBootstrap ? '' : DEMO_PASSWORD)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const from = (location.state as { from?: string } | null)?.from ?? '/'

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await login(email.trim(), password)
      navigate(from, { replace: true })
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message)
      } else {
        setError(t('login.unreachable'))
      }
    } finally {
      setBusy(false)
    }
  }

  const useAccount = (account: string) => {
    setEmail(account)
    setPassword(DEMO_PASSWORD)
    setError(null)
  }

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden px-4 py-10">
      {/* Ambient background */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -top-40 left-1/2 size-[520px] -translate-x-1/2 rounded-full bg-brand/10 blur-[120px]" />
        <div className="absolute bottom-0 start-0 size-72 rounded-full bg-info/10 blur-[100px]" />
      </div>

      <div className="relative w-full max-w-sm">
        <div className="mb-8 text-center">
          <span className="mb-4 inline-flex size-14 items-center justify-center rounded-2xl bg-brand/15 text-brand">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-7">
              <path d="M12 3 4 6v6c0 4.5 3.2 8.2 8 9 4.8-.8 8-4.5 8-9V6l-8-3Z" strokeLinejoin="round" />
              <path d="m9 12 2 2 4-4" strokeLinecap="round" />
            </svg>
          </span>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">OpenSafety</h1>
          <p className="mt-1.5 text-sm text-muted">
            {t('login.tagline')}
          </p>
        </div>

        <Card className="p-6">
          <form onSubmit={submit} className="space-y-4">
            <Field label={t('login.email')} required>
              <Input
                type="email"
                autoComplete="username"
                inputMode="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@company.com"
                required
                autoFocus={!needsBootstrap}
              />
            </Field>

            <Field label={t('login.password')} required error={error ?? undefined}>
              <Input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="••••••••"
                required
              />
            </Field>

            <Button type="submit" variant="primary" size="lg" block loading={busy}>
              {busy ? t('login.signingIn') : t('login.signIn')}
            </Button>
          </form>
        </Card>

        {!needsBootstrap ? (
          <div className="mt-5">
            <p className="mb-2 text-center text-[11px] tracking-wider text-faint uppercase">{t('login.demoAccounts')}</p>
            <div className="space-y-1.5">
              {DEMO_ACCOUNTS.map((account) => (
                <button
                  key={account.email}
                  type="button"
                  onClick={() => useAccount(account.email)}
                  className="flex w-full items-center gap-3 rounded-xl border border-edge bg-surface/60 px-3 py-2.5 text-start transition-colors hover:border-brand/40 hover:bg-raised"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-ink">{account.email}</p>
                    <p className="truncate text-[10px] text-faint">{t(account.detailKey)}</p>
                  </div>
                  <span className="shrink-0 rounded-md bg-raised px-1.5 py-0.5 text-[10px] text-muted">
                    {roleLabel(account.role)}
                  </span>
                </button>
              ))}
            </div>
            <p className="mt-3 text-center text-[11px] text-faint">
              {t('login.demoPassword')} <span className="font-mono text-muted">{DEMO_PASSWORD}</span>
            </p>
          </div>
        ) : (
          <p className="mt-5 text-center text-xs text-muted">
            {t('login.noAccount')}{' '}
            <button
              type="button"
              className="text-brand underline-offset-2 hover:underline"
              onClick={() => toast.push(t('login.bootstrapHint'))}
            >
              {t('login.createFirstAdmin')}
            </button>
          </p>
        )}

        <LanguageSwitcher className="mt-6 flex justify-center" />

        <p className="mt-6 text-center text-[10px] text-faint">
          {t('login.footer')}
        </p>
      </div>
    </div>
  )
}
