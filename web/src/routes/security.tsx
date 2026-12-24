import { useEffect, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  mfa,
  schedules,
  sso,
  tokens,
  webhooks,
  type MembershipRole,
} from '../lib/admin-api'
import { queryKeys } from '../lib/query'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { api } from '../lib/api'
import { formatDate, formatDateTime, formatRelative, membershipRoleLabel } from '../lib/format'
import type { Site, TemplateSummary } from '../lib/types'
import { ErrorNotice, ShowOnceBanner } from '../components/feedback'
import { QrCode } from '../components/qr'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
  Tabs,
  Textarea,
  Toggle,
  cn,
  useToast,
} from '../components/ui'

/**
 * Identity and integrations.
 *
 * Five surfaces, one page: the second factor that protects the person, the
 * provider that lets them sign in at all, the keys and endpoints that let other
 * software in, and the recurring work the instance runs on its own.
 *
 * Two rules run through all of them. Secrets exist exactly once — a TOTP seed,
 * a set of recovery codes, an `os_pat_…`, a webhook signing secret — so each is
 * shown in a panel that says so and can be copied before it is dismissed, and
 * never re-read from the API. And anything destructive says what it does before
 * it asks.
 */

type TabId = 'mfa' | 'sso' | 'tokens' | 'webhooks' | 'schedules'

const MEMBERSHIP_ROLES: MembershipRole[] = ['admin', 'manager', 'inspector', 'viewer']

const DELIVERY_STYLE: Record<string, string> = {
  delivered: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300',
  pending: 'border-brand/30 bg-brand/15 text-brand',
  failed: 'border-amber-500/30 bg-amber-500/15 text-amber-300',
  dead: 'border-rose-500/30 bg-rose-500/15 text-rose-300',
}

const DELIVERY_KEY: Record<string, string> = {
  delivered: 'security.webhooks.delivery.delivered',
  pending: 'security.webhooks.delivery.pending',
  failed: 'security.webhooks.delivery.failed',
  dead: 'security.webhooks.delivery.dead',
}

export default function SecurityPage() {
  const { t } = useI18n()
  const { hasPermission } = useSession()
  const [tab, setTab] = useState<TabId>('mfa')

  const tabs: { id: TabId; label: string }[] = [
    { id: 'mfa', label: t('security.tab.mfa') },
    ...(hasPermission('sso:manage') ? [{ id: 'sso' as const, label: t('security.tab.sso') }] : []),
    ...(hasPermission('apikey:read') || hasPermission('apitoken:manage')
      ? [{ id: 'tokens' as const, label: t('security.tab.tokens') }]
      : []),
    ...(hasPermission('webhook:manage') ? [{ id: 'webhooks' as const, label: t('security.tab.webhooks') }] : []),
    ...(hasPermission('schedule:manage') || hasPermission('inspection:read')
      ? [{ id: 'schedules' as const, label: t('security.tab.schedules') }]
      : []),
  ]

  const activeTab = tabs.some((entry) => entry.id === tab) ? tab : 'mfa'

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('security.title')}
        subtitle={<span className="text-muted">{t('security.subtitle')}</span>}
      />
      <Tabs tabs={tabs} value={activeTab} onChange={setTab} className="border-b border-edge" />

      {activeTab === 'mfa' ? <MfaTab /> : null}
      {activeTab === 'sso' ? <SsoTab /> : null}
      {activeTab === 'tokens' ? <TokensTab /> : null}
      {activeTab === 'webhooks' ? <WebhooksTab /> : null}
      {activeTab === 'schedules' ? <SchedulesTab /> : null}
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Shared pieces
 * ------------------------------------------------------------------ */

/** A read-only value the user is expected to copy somewhere else. */
function CopyRow({ label, value, hint }: { label: string; value: string; hint?: string }) {
  const { t } = useI18n()
  const toast = useToast()
  return (
    <div className="rounded-xl border border-edge bg-raised p-3">
      <p className="text-[11px] font-medium tracking-wide text-muted uppercase">{label}</p>
      <div className="mt-1.5 flex items-start gap-2">
        <code className="min-w-0 flex-1 break-all font-mono text-xs text-ink">{value}</code>
        <Button
          size="sm"
          className="shrink-0"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value)
              toast.push(t('common.copiedToClipboard', { item: label }), 'success')
            } catch {
              toast.push(t('common.clipboardBlocked'), 'error')
            }
          }}
        >
          {t('common.copy')}
        </Button>
      </div>
      {hint ? <p className="mt-1.5 text-[11px] text-faint">{hint}</p> : null}
    </div>
  )
}

/** Checkbox grid — there is no native multi-select worth using on a phone. */
function MultiSelect({
  options,
  selected,
  onChange,
  columns = 2,
}: {
  options: string[]
  selected: string[]
  onChange: (next: string[]) => void
  columns?: 1 | 2 | 3
}) {
  const toggle = (option: string) =>
    onChange(selected.includes(option) ? selected.filter((value) => value !== option) : [...selected, option])
  return (
    <div
      className={cn(
        'scrollbar-none max-h-56 gap-2 overflow-y-auto rounded-xl border border-edge bg-raised p-2',
        columns === 1 ? 'grid' : columns === 2 ? 'grid grid-cols-2' : 'grid grid-cols-2 sm:grid-cols-3',
      )}
    >
      {options.map((option) => (
        <Checkbox
          key={option}
          checked={selected.includes(option)}
          onChange={() => toggle(option)}
          label={<span className="font-mono text-xs">{option}</span>}
        />
      ))}
    </div>
  )
}

function PanelSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-5">
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton key={index} className="h-12 w-full" />
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * MFA
 * ------------------------------------------------------------------ */

interface Enrolment {
  factorId: string
  secret: string
  otpauthUri: string
  label: string
}

function MfaTab() {
  const { t } = useI18n()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [enrolling, setEnrolling] = useState<Enrolment | null>(null)
  const [code, setCode] = useState('')
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null)
  const [disabling, setDisabling] = useState<string | null>(null)
  const [disableCode, setDisableCode] = useState('')

  const factors = useQuery({ queryKey: queryKeys.mfaFactors, queryFn: () => mfa.factors() })
  const rows = factors.data?.factors ?? []

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.mfaFactors })
  }

  const start = useMutation({
    mutationFn: () => mfa.start(),
    onSuccess: (result) => {
      setCode('')
      setEnrolling({ factorId: result.factorId, secret: result.secret, otpauthUri: result.otpauthUri, label: result.label })
      invalidate()
    },
  })

  const confirm = useMutation({
    mutationFn: () => mfa.confirm(enrolling!.factorId, code.trim()),
    onSuccess: (result) => {
      setEnrolling(null)
      setCode('')
      // The plaintext codes live here and nowhere else: the server keeps hashes.
      setRecoveryCodes(result.recoveryCodes)
      confirm.reset()
      invalidate()
      toast.push(t('security.mfa.enabled'), 'success')
    },
  })

  const disable = useMutation({
    mutationFn: () => mfa.disable(disabling!, disableCode.trim()),
    onSuccess: () => {
      setDisabling(null)
      setDisableCode('')
      disable.reset()
      invalidate()
      toast.push(t('security.mfa.disabled'), 'success')
    },
  })

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
      <Card>
        <CardHeader
          title={t('security.mfa.title')}
          subtitle={t('security.mfa.subtitle')}
          action={
            <Button size="sm" variant="primary" loading={start.isPending} onClick={() => start.mutate()}>
              {t('security.mfa.enrol')}
            </Button>
          }
        />

        {factors.isLoading ? (
          <PanelSkeleton />
        ) : factors.error ? (
          <div className="p-4">
            <ErrorNotice
              message={t('security.mfa.loadError', { message: factors.error.message })}
              onRetry={() => void factors.refetch()}
              retryLabel={t('common.tryAgain')}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            title={t('security.mfa.empty')}
            description={t('security.mfa.emptyBody')}
            action={
              <Button variant="primary" loading={start.isPending} onClick={() => start.mutate()}>
                {t('security.mfa.enrol')}
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-edge">
            {rows.map((factor) => (
              <li key={factor.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-ink">{factor.label ?? factor.method}</span>
                    {factor.enabled ? (
                      <Badge className="border-emerald-500/25 bg-emerald-500/10 text-emerald-300" dot>
                        {t('security.mfa.active')}
                      </Badge>
                    ) : (
                      <Badge className="border-amber-500/30 bg-amber-500/15 text-amber-300" dot>
                        {t('security.mfa.pending')}
                      </Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] text-faint">
                    {t('security.mfa.added', { when: formatDate(factor.createdAt) })}
                    {factor.lastUsedAt ? ` · ${t('security.mfa.used', { when: formatRelative(factor.lastUsedAt) })}` : ''}
                  </p>
                </div>
                {factor.enabled ? (
                  <Button size="sm" onClick={() => { disable.reset(); setDisabling(factor.id) }}>
                    {t('security.mfa.disable')}
                  </Button>
                ) : (
                  // An unconfirmed factor still occupies a slot the server
                  // counts, so it has to be removable or repeated failed
                  // enrolments would eventually be refused outright.
                  <Button size="sm" onClick={() => { disable.reset(); setDisabling(factor.id) }}>
                    {t('common.discard')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="h-fit">
        <CardHeader title={t('security.mfa.recoveryCard')} subtitle={t('security.mfa.recoveryCardSubtitle')} />
        <div className="p-5">
          <p className="num text-3xl font-semibold text-ink">{factors.data?.recoveryCodesRemaining ?? '—'}</p>
          <p className="mt-1 text-xs text-muted">{t('security.mfa.recoveryRemaining')}</p>
        </div>
      </Card>

      {/* --- enrolment ------------------------------------------------- */}
      <Modal
        open={enrolling !== null}
        onClose={() => setEnrolling(null)}
        title={t('security.mfa.enrolTitle')}
        description={enrolling?.label}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEnrolling(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={confirm.isPending}
              disabled={code.trim().length < 6}
              onClick={() => confirm.mutate()}
            >
              {t('security.mfa.confirm')}
            </Button>
          </>
        }
      >
        {enrolling ? (
          <div className="space-y-4">
            <ShowOnceBanner title={t('security.mfa.secretTitle')}>{t('security.mfa.secretBody')}</ShowOnceBanner>
            <div className="flex flex-col items-center gap-3">
              <QrCode value={enrolling.otpauthUri} size={180} />
              <p className="text-center text-xs text-muted">{t('security.mfa.scanHint')}</p>
            </div>
            <CopyRow label={t('security.mfa.secretLabel')} value={enrolling.secret} />
            <Field label={t('security.mfa.code')} hint={t('security.mfa.codeHint')}>
              <Input
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\s/g, ''))}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={8}
                placeholder="000000"
                className="num tracking-[0.3em]"
              />
            </Field>
            {confirm.error ? <ErrorNotice message={confirm.error.message} /> : null}
          </div>
        ) : null}
      </Modal>

      {/* --- disable ---------------------------------------------------- */}
      <Modal
        open={disabling !== null}
        onClose={() => setDisabling(null)}
        size="sm"
        title={t('security.mfa.disableTitle')}
        description={t('security.mfa.disableBody')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDisabling(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={disable.isPending}
              disabled={disableCode.trim().length < 6}
              onClick={() => disable.mutate()}
            >
              {t('security.mfa.disable')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label={t('security.mfa.code')} hint={t('security.mfa.disableCodeHint')}>
            <Input
              value={disableCode}
              onChange={(event) => setDisableCode(event.target.value.replace(/\s/g, ''))}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              className="num tracking-[0.3em]"
            />
          </Field>
          {disable.error ? <ErrorNotice message={disable.error.message} /> : null}
        </div>
      </Modal>

      {/* --- recovery codes, shown once --------------------------------- */}
      <Modal
        open={recoveryCodes !== null}
        onClose={() => setRecoveryCodes(null)}
        title={t('security.mfa.recoveryTitle')}
        description={t('security.mfa.recoveryBody')}
        footer={
          <Button variant="primary" onClick={() => setRecoveryCodes(null)}>
            {t('security.mfa.recoveryStored')}
          </Button>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {recoveryCodes?.map((value) => (
              <code key={value} className="rounded-lg border border-edge bg-raised px-2 py-1.5 text-center font-mono text-xs text-ink">
                {value}
              </code>
            ))}
          </div>
          <Button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText((recoveryCodes ?? []).join('\n'))
                toast.push(t('common.copiedToClipboard', { item: t('security.mfa.recoveryTitle') }), 'success')
              } catch {
                toast.push(t('common.clipboardBlocked'), 'error')
              }
            }}
          >
            {t('security.mfa.copyAll')}
          </Button>
        </div>
      </Modal>
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * SSO
 * ------------------------------------------------------------------ */

function SsoTab() {
  const { t } = useI18n()
  const toast = useToast()
  const queryClient = useQueryClient()

  const [form, setForm] = useState({
    issuer: '',
    clientId: '',
    clientSecret: '',
    scopes: 'openid email profile',
    emailDomain: '',
    jitProvision: true,
    autoAssignByDomain: false,
    allowUnverifiedEmail: false,
    defaultRole: 'inspector' as MembershipRole,
    enabled: false,
  })
  const [removing, setRemoving] = useState(false)

  const config = useQuery({ queryKey: queryKeys.ssoConfig, queryFn: () => sso.config() })

  useEffect(() => {
    const loaded = config.data
    if (!loaded) return
    setForm({
      issuer: loaded.issuer ?? '',
      clientId: loaded.clientId ?? '',
      clientSecret: '',
      scopes: loaded.scopes,
      emailDomain: loaded.emailDomain ?? '',
      jitProvision: loaded.jitProvision,
      autoAssignByDomain: loaded.autoAssignByDomain,
      allowUnverifiedEmail: loaded.allowUnverifiedEmail,
      defaultRole: loaded.defaultRole,
      enabled: loaded.enabled,
    })
  }, [config.data])

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: queryKeys.ssoConfig })

  const save = useMutation({
    mutationFn: () =>
      sso.save({
        issuer: form.issuer.trim(),
        clientId: form.clientId.trim(),
        ...(form.clientSecret.trim() ? { clientSecret: form.clientSecret.trim() } : {}),
        scopes: form.scopes.trim(),
        emailDomain: form.emailDomain.trim() || null,
        jitProvision: form.jitProvision,
        autoAssignByDomain: form.autoAssignByDomain,
        allowUnverifiedEmail: form.allowUnverifiedEmail,
        defaultRole: form.defaultRole,
        enabled: form.enabled,
      }),
    onSuccess: () => {
      save.reset()
      setForm((value) => ({ ...value, clientSecret: '' }))
      invalidate()
      toast.push(t('security.sso.saved'), 'success')
    },
  })

  const remove = useMutation({
    mutationFn: () => sso.remove(),
    onSuccess: () => {
      setRemoving(false)
      remove.reset()
      invalidate()
      toast.push(t('security.sso.removed'), 'success')
    },
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate()
  }

  return (
    <Card>
      <CardHeader
        title={t('security.sso.title')}
        subtitle={t('security.sso.subtitle')}
        action={
          config.data?.configured ? (
            <Button size="sm" variant="danger" onClick={() => { remove.reset(); setRemoving(true) }}>
              {t('security.sso.remove')}
            </Button>
          ) : null
        }
      />

      <div className="space-y-5 p-5">
        <div className="rounded-xl border border-brand/30 bg-brand/10 p-4">
          <p className="text-xs leading-relaxed text-ink">{t('security.sso.discoveryHint')}</p>
        </div>

        {config.data?.redirectUri ? (
          <CopyRow label={t('security.sso.redirectUri')} value={config.data.redirectUri} hint={t('security.sso.redirectHint')} />
        ) : null}

        {config.isLoading ? (
          <PanelSkeleton rows={4} />
        ) : (
          <form className="space-y-4" onSubmit={submit}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('security.sso.issuer')} required hint={t('security.sso.issuerHint')}>
                <Input
                  value={form.issuer}
                  onChange={(event) => setForm((value) => ({ ...value, issuer: event.target.value }))}
                  placeholder="https://login.microsoftonline.com/tenant/v2.0"
                  inputMode="url"
                  spellCheck={false}
                />
              </Field>
              <Field label={t('security.sso.clientId')} required>
                <Input
                  value={form.clientId}
                  onChange={(event) => setForm((value) => ({ ...value, clientId: event.target.value }))}
                  spellCheck={false}
                  className="font-mono"
                />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('security.sso.clientSecret')} hint={t('security.sso.clientSecretHint')}>
                <Input
                  type="password"
                  value={form.clientSecret}
                  onChange={(event) => setForm((value) => ({ ...value, clientSecret: event.target.value }))}
                  autoComplete="off"
                  spellCheck={false}
                />
              </Field>
              <Field label={t('security.sso.scopes')} hint={t('security.sso.scopesHint')}>
                <Input
                  value={form.scopes}
                  onChange={(event) => setForm((value) => ({ ...value, scopes: event.target.value }))}
                  spellCheck={false}
                />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('security.sso.emailDomain')} hint={t('security.sso.emailDomainHint')}>
                <Input
                  value={form.emailDomain}
                  onChange={(event) => setForm((value) => ({ ...value, emailDomain: event.target.value }))}
                  placeholder="company.com"
                  spellCheck={false}
                />
              </Field>
              <Field label={t('security.sso.defaultRole')}>
                <Select
                  value={form.defaultRole}
                  onChange={(event) => setForm((value) => ({ ...value, defaultRole: event.target.value as MembershipRole }))}
                >
                  {MEMBERSHIP_ROLES.map((role) => (
                    <option key={role} value={role}>
                      {membershipRoleLabel(role)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Toggle
                checked={form.jitProvision}
                onChange={(next) => setForm((value) => ({ ...value, jitProvision: next }))}
                label={t('security.sso.jit')}
                description={t('security.sso.jitDesc')}
              />
              <Toggle
                checked={form.autoAssignByDomain}
                onChange={(next) => setForm((value) => ({ ...value, autoAssignByDomain: next }))}
                label={t('security.sso.autoAssign')}
                description={t('security.sso.autoAssignDesc')}
              />
              <Toggle
                checked={form.allowUnverifiedEmail}
                onChange={(next) => setForm((value) => ({ ...value, allowUnverifiedEmail: next }))}
                label={t('security.sso.allowUnverified')}
                description={t('security.sso.allowUnverifiedDesc')}
              />
              <Toggle
                checked={form.enabled}
                onChange={(next) => setForm((value) => ({ ...value, enabled: next }))}
                label={t('security.sso.enabled')}
                description={t('security.sso.enabledDesc')}
              />
            </div>

            {save.error ? <ErrorNotice message={save.error.message} /> : null}

            <div className="flex justify-end">
              <Button type="submit" variant="primary" loading={save.isPending}>
                {save.isPending ? t('common.saving') : t('security.sso.save')}
              </Button>
            </div>
          </form>
        )}
      </div>

      <Modal
        open={removing}
        onClose={() => setRemoving(false)}
        size="sm"
        title={t('security.sso.removeTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
              {t('security.sso.remove')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">{t('security.sso.removeBody')}</p>
        {remove.error ? <div className="mt-3"><ErrorNotice message={remove.error.message} /></div> : null}
      </Modal>
    </Card>
  )
}

/* ------------------------------------------------------------------ *
 * API tokens
 * ------------------------------------------------------------------ */

interface MintedSecret {
  name: string
  token: string
}

function TokensTab() {
  const { t } = useI18n()
  const toast = useToast()
  const queryClient = useQueryClient()
  const createFormId = 'token-create-form'

  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [scopes, setScopes] = useState<string[]>([])
  const [serviceAccount, setServiceAccount] = useState(false)
  const [expiresInDays, setExpiresInDays] = useState('90')
  const [revoking, setRevoking] = useState<string | null>(null)
  const [rotating, setRotating] = useState<string | null>(null)
  const [minted, setMinted] = useState<MintedSecret | null>(null)

  const list = useQuery({ queryKey: queryKeys.tokens, queryFn: () => tokens.list() })
  const rows = list.data?.tokens ?? []
  const available = list.data?.availableScopes ?? []

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: queryKeys.tokens })

  const create = useMutation({
    mutationFn: () =>
      tokens.create({
        name: name.trim(),
        scopes,
        serviceAccount,
        ...(Number(expiresInDays) > 0 ? { expiresInDays: Number(expiresInDays) } : {}),
      }),
    onSuccess: (result) => {
      setCreating(false)
      setName('')
      setScopes([])
      setServiceAccount(false)
      create.reset()
      invalidate()
      // The only copy of the plaintext: it is hashed server-side from here on.
      setMinted({ name: result.name, token: result.token })
    },
    onError: () => {
      /* surfaced inline */
    },
  })

  const revoke = useMutation({
    mutationFn: (id: string) => tokens.revoke(id),
    onSuccess: () => {
      setRevoking(null)
      revoke.reset()
      invalidate()
      toast.push(t('security.tokens.revoked'), 'success')
    },
  })

  const rotate = useMutation({
    mutationFn: (id: string) => tokens.rotate(id),
    onSuccess: (result) => {
      setRotating(null)
      rotate.reset()
      invalidate()
      setMinted({ name: result.name, token: result.token })
    },
  })

  const submitCreate = (event: FormEvent) => {
    event.preventDefault()
    if (name.trim().length < 2 || scopes.length === 0) return
    create.mutate()
  }

  return (
    <Card>
      <CardHeader
        title={t('security.tokens.title')}
        subtitle={t('security.tokens.subtitle')}
        action={
          <Button size="sm" variant="primary" onClick={() => { create.reset(); setCreating(true) }}>
            {t('security.tokens.create')}
          </Button>
        }
      />

      {list.isLoading ? (
        <PanelSkeleton />
      ) : list.error ? (
        <div className="p-4">
          <ErrorNotice
            message={t('security.tokens.loadError', { message: list.error.message })}
            onRetry={() => void list.refetch()}
            retryLabel={t('common.tryAgain')}
          />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          title={t('security.tokens.empty')}
          description={t('security.tokens.emptyBody')}
          action={
            <Button variant="primary" onClick={() => setCreating(true)}>
              {t('security.tokens.create')}
            </Button>
          }
        />
      ) : (
        <ul className="divide-y divide-edge">
          {rows.map((token) => (
            <li key={token.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-sm font-medium text-ink">{token.name}</span>
                  <code className="rounded-md bg-raised px-1.5 py-0.5 font-mono text-[11px] text-muted">{token.prefix}…</code>
                  {token.serviceAccount ? (
                    <Badge>{t('security.tokens.serviceAccount')}</Badge>
                  ) : null}
                  {token.revokedAt ? (
                    <Badge className="border-rose-500/30 bg-rose-500/15 text-rose-300" dot>
                      {t('security.tokens.revokedBadge')}
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-0.5 break-words font-mono text-[11px] text-faint">{token.scopes.join(' · ')}</p>
                <p className="mt-0.5 text-[11px] text-faint">
                  {t('security.tokens.created', { when: formatRelative(token.createdAt) })}
                  {token.lastUsedAt ? ` · ${t('security.tokens.lastUsed', { when: formatRelative(token.lastUsedAt) })}` : ''}
                  {token.expiresAt ? ` · ${t('security.tokens.expires', { when: formatDate(token.expiresAt) })}` : ''}
                </p>
              </div>
              {token.revokedAt ? null : (
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" onClick={() => { rotate.reset(); setRotating(token.id) }}>
                    {t('security.tokens.rotate')}
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => { revoke.reset(); setRevoking(token.id) }}>
                    {t('security.tokens.revoke')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* --- create ------------------------------------------------------ */}
      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title={t('security.tokens.createTitle')}
        description={t('security.tokens.createDescription')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreating(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form={createFormId}
              loading={create.isPending}
              disabled={name.trim().length < 2 || scopes.length === 0}
            >
              {t('security.tokens.create')}
            </Button>
          </>
        }
      >
        <form id={createFormId} className="space-y-4" onSubmit={submitCreate}>
          <Field label={t('security.tokens.name')} required>
            <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Zapier nightly sync" />
          </Field>
          <Field
            label={t('security.tokens.scopes')}
            required
            hint={t('security.tokens.scopesHint')}
            error={scopes.length === 0 ? t('security.tokens.scopesRequired') : undefined}
          >
            <MultiSelect options={available} selected={scopes} onChange={setScopes} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('security.tokens.expiry')} hint={t('security.tokens.expiryHint')}>
              <Input
                type="number"
                min={1}
                max={365}
                inputMode="numeric"
                value={expiresInDays}
                onChange={(event) => setExpiresInDays(event.target.value)}
              />
            </Field>
            <div className="flex items-end">
              <Toggle
                checked={serviceAccount}
                onChange={setServiceAccount}
                label={t('security.tokens.serviceAccount')}
                description={t('security.tokens.serviceAccountDesc')}
              />
            </div>
          </div>
          {create.error ? <ErrorNotice message={create.error.message} /> : null}
        </form>
      </Modal>

      {/* --- revoke ------------------------------------------------------ */}
      <Modal
        open={revoking !== null}
        onClose={() => setRevoking(null)}
        size="sm"
        title={t('security.tokens.revokeTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRevoking(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" loading={revoke.isPending} onClick={() => revoke.mutate(revoking ?? '')}>
              {t('security.tokens.revoke')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">{t('security.tokens.revokeBody')}</p>
        {revoke.error ? <div className="mt-3"><ErrorNotice message={revoke.error.message} /></div> : null}
      </Modal>

      {/* --- rotate ------------------------------------------------------ */}
      <Modal
        open={rotating !== null}
        onClose={() => setRotating(null)}
        size="sm"
        title={t('security.tokens.rotateTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRotating(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" loading={rotate.isPending} onClick={() => rotate.mutate(rotating ?? '')}>
              {t('security.tokens.rotate')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">{t('security.tokens.rotateBody')}</p>
        {rotate.error ? <div className="mt-3"><ErrorNotice message={rotate.error.message} /></div> : null}
      </Modal>

      {/* --- the one and only copy ---------------------------------------- */}
      <Modal
        open={minted !== null}
        onClose={() => setMinted(null)}
        title={t('security.tokens.mintedTitle')}
        description={minted?.name}
        footer={
          <Button variant="primary" onClick={() => setMinted(null)}>
            {t('security.tokens.stored')}
          </Button>
        }
      >
        <div className="space-y-3">
          <ShowOnceBanner title={t('security.tokens.mintedOnce')}>{t('security.tokens.mintedBody')}</ShowOnceBanner>
          <CopyRow label={t('security.tokens.tokenLabel')} value={minted?.token ?? ''} />
        </div>
      </Modal>
    </Card>
  )
}

/* ------------------------------------------------------------------ *
 * Webhooks
 * ------------------------------------------------------------------ */

function WebhooksTab() {
  const { t } = useI18n()
  const toast = useToast()
  const queryClient = useQueryClient()
  const createFormId = 'webhook-create-form'

  const [creating, setCreating] = useState(false)
  const [url, setUrl] = useState('')
  const [events, setEvents] = useState<string[]>([])
  const [description, setDescription] = useState('')
  const [secret, setSecret] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [urlError, setUrlError] = useState<string | null>(null)

  const list = useQuery({ queryKey: queryKeys.webhooks, queryFn: () => webhooks.list() })
  const catalogue = useQuery({ queryKey: queryKeys.webhookEvents, queryFn: () => webhooks.events() })
  const deliveries = useQuery({ queryKey: queryKeys.webhookDeliveries, queryFn: () => webhooks.deliveries() })
  const rows = list.data?.webhooks ?? []

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.webhooks })
    void queryClient.invalidateQueries({ queryKey: queryKeys.webhookDeliveries })
  }

  const create = useMutation({
    mutationFn: () =>
      webhooks.create({
        url: url.trim(),
        events,
        ...(description.trim() ? { description: description.trim() } : {}),
      }),
    onSuccess: (result) => {
      setCreating(false)
      setUrl('')
      setEvents([])
      setDescription('')
      setUrlError(null)
      create.reset()
      invalidate()
      // The signing secret is returned exactly here and never again.
      setSecret(result.secret)
    },
  })

  const setEnabled = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => webhooks.update(id, { enabled }),
    onSuccess: (_result, variables) => {
      invalidate()
      toast.push(t(variables.enabled ? 'security.webhooks.resumed' : 'security.webhooks.paused'), 'success')
    },
    onError: (error) => toast.push(error.message, 'error'),
  })

  const remove = useMutation({
    mutationFn: (id: string) => webhooks.remove(id),
    onSuccess: () => {
      setDeleting(null)
      remove.reset()
      invalidate()
      toast.push(t('security.webhooks.deleted'), 'success')
    },
  })

  const submitCreate = (event: FormEvent) => {
    event.preventDefault()
    if (!/^https?:\/\/\S+$/i.test(url.trim())) {
      setUrlError(t('security.webhooks.urlInvalid'))
      return
    }
    if (events.length === 0) return
    setUrlError(null)
    create.mutate()
  }

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card>
        <CardHeader
          title={t('security.webhooks.title')}
          subtitle={t('security.webhooks.subtitle')}
          action={
            <Button size="sm" variant="primary" onClick={() => { create.reset(); setCreating(true) }}>
              {t('security.webhooks.create')}
            </Button>
          }
        />

        {list.isLoading ? (
          <PanelSkeleton />
        ) : list.error ? (
          <div className="p-4">
            <ErrorNotice
              message={t('security.webhooks.loadError', { message: list.error.message })}
              onRetry={() => void list.refetch()}
              retryLabel={t('common.tryAgain')}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            title={t('security.webhooks.empty')}
            description={t('security.webhooks.emptyBody')}
            action={
              <Button variant="primary" onClick={() => setCreating(true)}>
                {t('security.webhooks.create')}
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-edge">
            {rows.map((hook) => (
              <li key={hook.id} className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 flex-1 truncate font-mono text-xs text-ink">{hook.url}</p>
                  <Badge
                    className={
                      hook.enabled
                        ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                        : 'border-edge bg-overlay text-faint'
                    }
                    dot
                  >
                    {hook.enabled ? t('security.webhooks.enabled') : t('security.webhooks.pausedBadge')}
                  </Badge>
                </div>
                {hook.description ? <p className="text-xs text-muted">{hook.description}</p> : null}
                <p className="break-words font-mono text-[11px] text-faint">{hook.events.join(' · ')}</p>
                <p className="text-[11px] text-faint">
                  {hook.lastDeliveryAt
                    ? t('security.webhooks.lastDelivery', {
                        when: formatRelative(hook.lastDeliveryAt),
                        status: hook.lastStatus ?? '—',
                      })
                    : t('security.webhooks.neverDelivered')}
                </p>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    loading={setEnabled.isPending}
                    onClick={() => setEnabled.mutate({ id: hook.id, enabled: !hook.enabled })}
                  >
                    {hook.enabled ? t('security.webhooks.pause') : t('security.webhooks.resume')}
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => { remove.reset(); setDeleting(hook.id) }}>
                    {t('security.webhooks.delete')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title={t('security.webhooks.deliveries')} subtitle={t('security.webhooks.deliveriesSubtitle')} />
        <div className="space-y-3 border-b border-edge p-4">
          <p className="text-xs leading-relaxed text-muted">
            {t('security.webhooks.signing', {
              header: catalogue.data?.signatureHeader ?? 'X-OpenSafety-Signature',
              algorithm: catalogue.data?.signingAlgorithm ?? 'sha256',
            })}
          </p>
        </div>
        {deliveries.isLoading ? (
          <PanelSkeleton rows={4} />
        ) : deliveries.error ? (
          <div className="p-4">
            <ErrorNotice
              message={t('security.webhooks.deliveriesError', { message: deliveries.error.message })}
              onRetry={() => void deliveries.refetch()}
              retryLabel={t('common.tryAgain')}
            />
          </div>
        ) : (deliveries.data?.deliveries ?? []).length === 0 ? (
          <EmptyState title={t('security.webhooks.noDeliveries')} />
        ) : (
          <ul className="max-h-96 divide-y divide-edge overflow-y-auto">
            {(deliveries.data?.deliveries ?? []).map((delivery) => (
              <li key={delivery.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <p className="truncate font-mono text-xs text-ink">{delivery.event}</p>
                  <p className="text-[11px] text-faint">
                    {formatRelative(delivery.createdAt)}
                    {delivery.responseStatus ? ` · HTTP ${delivery.responseStatus}` : ''}
                    {` · ${t('security.webhooks.attempts', { count: delivery.attempts })}`}
                  </p>
                </div>
                <Badge className={DELIVERY_STYLE[delivery.status] ?? 'border-edge bg-raised text-muted'}>
                  {t(DELIVERY_KEY[delivery.status] ?? 'security.webhooks.delivery.pending')}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* --- create ------------------------------------------------------ */}
      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title={t('security.webhooks.createTitle')}
        description={t('security.webhooks.createDescription')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreating(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form={createFormId}
              loading={create.isPending}
              disabled={events.length === 0}
            >
              {t('security.webhooks.create')}
            </Button>
          </>
        }
      >
        <form id={createFormId} className="space-y-4" onSubmit={submitCreate}>
          <Field label={t('security.webhooks.url')} required error={urlError ?? undefined}>
            <Input
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://hooks.example.com/opensafety"
              inputMode="url"
              spellCheck={false}
            />
          </Field>
          <Field
            label={t('security.webhooks.events')}
            required
            error={events.length === 0 ? t('security.webhooks.eventsRequired') : undefined}
          >
            <MultiSelect options={catalogue.data?.events ?? []} selected={events} onChange={setEvents} columns={1} />
          </Field>
          <Field label={t('security.webhooks.description')} hint={t('common.optional')}>
            <Textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={2}
              maxLength={240}
            />
          </Field>
          {create.error ? <ErrorNotice message={create.error.message} /> : null}
        </form>
      </Modal>

      {/* --- delete ------------------------------------------------------ */}
      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        size="sm"
        title={t('security.webhooks.deleteTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(deleting ?? '')}>
              {t('security.webhooks.delete')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">{t('security.webhooks.deleteBody')}</p>
        {remove.error ? <div className="mt-3"><ErrorNotice message={remove.error.message} /></div> : null}
      </Modal>

      {/* --- the signing secret, once ------------------------------------- */}
      <Modal
        open={secret !== null}
        onClose={() => setSecret(null)}
        title={t('security.webhooks.secretTitle')}
        footer={
          <Button variant="primary" onClick={() => setSecret(null)}>
            {t('security.webhooks.secretStored')}
          </Button>
        }
      >
        <div className="space-y-3">
          <ShowOnceBanner title={t('security.webhooks.secretOnce')}>{t('security.webhooks.secretBody')}</ShowOnceBanner>
          <CopyRow label={t('security.webhooks.secretLabel')} value={secret ?? ''} />
        </div>
      </Modal>
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Schedules
 * ------------------------------------------------------------------ */

/** The server adds `templateName`/`siteName` to each schedule row. */
type ScheduleRow = Awaited<ReturnType<typeof schedules.list>>['schedules'][number] & {
  templateName?: string | null
  siteName?: string | null
}

function SchedulesTab() {
  const { t } = useI18n()
  const toast = useToast()
  const queryClient = useQueryClient()
  const createFormId = 'schedule-create-form'

  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState({
    name: '',
    templateId: '',
    siteId: '',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
    startAt: '',
    autoClose: false,
  })
  const [startError, setStartError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)

  const list = useQuery({ queryKey: queryKeys.schedules, queryFn: () => schedules.list() })
  const sites = useQuery({ queryKey: queryKeys.sites(), queryFn: () => api.get<{ sites: Site[] }>('/api/sites') })
  const templates = useQuery({
    queryKey: queryKeys.templates(),
    queryFn: () => api.get<{ templates: TemplateSummary[] }>('/api/templates'),
  })
  const rows = (list.data?.schedules ?? []) as ScheduleRow[]

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: queryKeys.schedules })

  const create = useMutation({
    mutationFn: () =>
      schedules.create({
        name: form.name.trim(),
        templateId: form.templateId,
        siteId: form.siteId,
        rrule: form.rrule.trim(),
        startAt: new Date(form.startAt).toISOString(),
        autoClose: form.autoClose,
      }),
    onSuccess: () => {
      setCreating(false)
      setStartError(null)
      setForm({ name: '', templateId: '', siteId: '', rrule: 'FREQ=WEEKLY;BYDAY=MO', startAt: '', autoClose: false })
      create.reset()
      invalidate()
      toast.push(t('security.schedules.created'), 'success')
    },
  })

  const setActive = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) => schedules.update(id, { active }),
    onSuccess: (_result, variables) => {
      invalidate()
      toast.push(t(variables.active ? 'security.schedules.resumed' : 'security.schedules.paused'), 'success')
    },
    onError: (error) => toast.push(error.message, 'error'),
  })

  const remove = useMutation({
    mutationFn: (id: string) => schedules.remove(id),
    onSuccess: () => {
      setDeleting(null)
      remove.reset()
      invalidate()
      toast.push(t('security.schedules.deleted'), 'success')
    },
  })

  const submitCreate = (event: FormEvent) => {
    event.preventDefault()
    const startsAt = new Date(form.startAt)
    if (!form.name.trim() || !form.templateId || !form.siteId) return
    // A half-typed date input can still hand over an unparseable value; an
    // export-quality ISO string or a clear inline error, never a RangeError.
    if (form.startAt && Number.isNaN(startsAt.getTime())) {
      create.reset()
      setStartError(t('security.schedules.startInvalid'))
      return
    }
    setStartError(null)
    create.mutate()
  }

  const ready = form.name.trim().length > 1 && Boolean(form.templateId) && Boolean(form.siteId) && Boolean(form.startAt)

  return (
    <Card>
      <CardHeader
        title={t('security.schedules.title')}
        subtitle={t('security.schedules.subtitle')}
        action={
          <Button size="sm" variant="primary" onClick={() => { create.reset(); setCreating(true) }}>
            {t('security.schedules.create')}
          </Button>
        }
      />

      {list.isLoading ? (
        <PanelSkeleton />
      ) : list.error ? (
        <div className="p-4">
          <ErrorNotice
            message={t('security.schedules.loadError', { message: list.error.message })}
            onRetry={() => void list.refetch()}
            retryLabel={t('common.tryAgain')}
          />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          title={t('security.schedules.empty')}
          description={t('security.schedules.emptyBody')}
          action={
            <Button variant="primary" onClick={() => setCreating(true)}>
              {t('security.schedules.create')}
            </Button>
          }
        />
      ) : (
        <ul className="divide-y divide-edge">
          {rows.map((row) => (
            <li key={row.id} className="space-y-2 p-4">
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{row.name}</p>
                <Badge
                  className={
                    row.active
                      ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                      : 'border-edge bg-overlay text-faint'
                  }
                  dot
                >
                  {row.active ? t('security.schedules.active') : t('security.schedules.pausedBadge')}
                </Badge>
              </div>
              <p className="truncate text-xs text-muted">
                {row.siteName ?? row.siteId} · {row.templateName ?? row.templateId}
              </p>
              <p className="truncate font-mono text-[11px] text-faint">
                {row.rrule} · {row.timezone}
              </p>
              <p className="text-[11px] text-faint">
                {row.nextRunAt
                  ? t('security.schedules.nextRun', { when: formatDateTime(row.nextRunAt) })
                  : t('security.schedules.noNextRun')}
                {row.autoClose ? ` · ${t('security.schedules.autoCloseBadge')}` : ''}
              </p>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  loading={setActive.isPending}
                  onClick={() => setActive.mutate({ id: row.id, active: !row.active })}
                >
                  {row.active ? t('security.schedules.pause') : t('security.schedules.resume')}
                </Button>
                <Button size="sm" variant="danger" onClick={() => { remove.reset(); setDeleting(row.id) }}>
                  {t('security.schedules.delete')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title={t('security.schedules.createTitle')}
        description={t('security.schedules.createDescription')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreating(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" type="submit" form={createFormId} loading={create.isPending} disabled={!ready}>
              {t('security.schedules.create')}
            </Button>
          </>
        }
      >
        <form id={createFormId} className="space-y-4" onSubmit={submitCreate}>
          <Field label={t('security.schedules.name')} required>
            <Input
              value={form.name}
              onChange={(event) => setForm((value) => ({ ...value, name: event.target.value }))}
              placeholder="Monday fire rounds"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('security.schedules.template')} required>
              <Select
                value={form.templateId}
                onChange={(event) => setForm((value) => ({ ...value, templateId: event.target.value }))}
              >
                <option value="">{t('common.none')}</option>
                {(templates.data?.templates ?? [])
                  .filter((template) => !template.isArchived)
                  .map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label={t('security.schedules.site')} required>
              <Select
                value={form.siteId}
                onChange={(event) => setForm((value) => ({ ...value, siteId: event.target.value }))}
              >
                <option value="">{t('common.none')}</option>
                {(sites.data?.sites ?? [])
                  .filter((site) => site.isActive)
                  .map((site) => (
                    <option key={site.id} value={site.id}>
                      {site.name}
                    </option>
                  ))}
              </Select>
            </Field>
          </div>
          <Field label={t('security.schedules.rrule')} required hint={t('security.schedules.rruleHint')}>
            <Input
              value={form.rrule}
              onChange={(event) => setForm((value) => ({ ...value, rrule: event.target.value }))}
              spellCheck={false}
              className="font-mono"
            />
          </Field>
          <Field
            label={t('security.schedules.start')}
            required
            hint={t('security.schedules.startHint')}
            error={startError ?? undefined}
          >
            <Input
              type="datetime-local"
              value={form.startAt}
              onChange={(event) => setForm((value) => ({ ...value, startAt: event.target.value }))}
            />
          </Field>
          <Toggle
            checked={form.autoClose}
            onChange={(next) => setForm((value) => ({ ...value, autoClose: next }))}
            label={t('security.schedules.autoClose')}
            description={t('security.schedules.autoCloseDesc')}
          />
          {create.error ? <ErrorNotice message={create.error.message} /> : null}
        </form>
      </Modal>

      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        size="sm"
        title={t('security.schedules.deleteTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(deleting ?? '')}>
              {t('security.schedules.delete')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">{t('security.schedules.deleteBody')}</p>
        {remove.error ? <div className="mt-3"><ErrorNotice message={remove.error.message} /></div> : null}
      </Modal>
    </Card>
  )
}
