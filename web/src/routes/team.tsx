import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, qs } from '../lib/api'
import { queryKeys } from '../lib/query'
import { useSession } from '../lib/session'
import { translate, useI18n } from '../lib/i18n'
import { formatDate, formatRelative, roleLabel } from '../lib/format'
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
  Stat,
  Tabs,
  cn,
  useToast,
} from '../components/ui'
import type { Role, User } from '../lib/types'

const ROLES: Role[] = ['admin', 'manager', 'inspector', 'viewer']

const ROLE_STYLE: Record<Role, string> = {
  admin: 'border-info/30 bg-info/15 text-info',
  manager: 'border-brand/30 bg-brand/15 text-brand',
  inspector: 'border-edge bg-raised text-muted',
  viewer: 'border-edge bg-raised text-faint',
}

const SELF_HINT = 'team.selfHint'
const LAST_ADMIN_HINT = 'team.lastAdminHint'

type RoleFilter = 'all' | Role

interface UserFormValues {
  name: string
  email: string
  password: string
  role: Role
  jobTitle: string
  phone: string
}

/** Mirrors the server's password rules so the form can fail fast. */
function passwordProblems(password: string): string[] {
  const problems: string[] = []
  if (password.length < 8) problems.push(translate('team.passwordAtLeast'))
  if (!/[a-zA-Z]/.test(password)) problems.push(translate('team.passwordLetter'))
  if (!/[0-9]/.test(password)) problems.push(translate('team.passwordNumber'))
  return problems
}

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const iconPaths = {
  pencil: 'M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3Z',
  power: 'M12 4v8m5-5.5a7 7 0 1 1-10 0',
  plus: 'M12 5v14M5 12h14',
  copy: 'M9 9h10v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V9Zm3-4H6a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1',
} as const

function Icon({ path, className }: { path: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className={cn('size-4', className)}>
      <path d={path} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function RoleBadge({ role }: { role: Role }) {
  return <Badge className={ROLE_STYLE[role]}>{roleLabel(role)}</Badge>
}

export default function TeamPage() {
  const { user } = useSession()
  const { t } = useI18n()
  const toast = useToast()
  const queryClient = useQueryClient()

  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all')
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<User | null>(null)
  const [toggling, setToggling] = useState<{ user: User; next: boolean } | null>(null)
  const [created, setCreated] = useState<User | null>(null)
  const [inlineError, setInlineError] = useState<string | null>(null)

  // Debounce the search so every keystroke does not hit the API.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 250)
    return () => clearTimeout(timer)
  }, [searchInput])

  const params = { q: search }
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.users(params),
    queryFn: () => api.get<{ users: User[] }>(`/api/users${qs(params)}`),
    placeholderData: (previous) => previous,
  })
  const users = data?.users ?? []

  const summary = useMemo(() => {
    const count: Record<Role | 'active', number> = { admin: 0, manager: 0, inspector: 0, viewer: 0, active: 0 }
    for (const person of users) {
      if (person.role in count) count[person.role] += 1
      if (person.isActive) count.active += 1
    }
    return { total: users.length, ...count }
  }, [users])

  /**
   * Only knowable when the list is unfiltered: with a search active the API
   * returns a subset, so the last-admin rule is left to the server.
   */
  const activeAdmins = useMemo(
    () => (search ? null : users.filter((person) => person.role === 'admin' && person.isActive).length),
    [users, search],
  )

  const visible = useMemo(
    () => (roleFilter === 'all' ? users : users.filter((person) => person.role === roleFilter)),
    [users, roleFilter],
  )

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['users'] })

  const createMutation = useMutation({
    mutationFn: async (values: UserFormValues) => {
      const body = {
        name: values.name.trim(),
        email: values.email.trim().toLowerCase(),
        password: values.password,
        role: values.role,
        jobTitle: values.jobTitle.trim() || null,
        phone: values.phone.trim() || null,
      }
      return api.post<{ user: User }>('/api/users', body)
    },
    onSuccess: (result) => {
      setCreating(false)
      setCreated(result.user)
      createMutation.reset()
      void refresh()
      toast.push(t('team.addedToast', { name: result.user.name }), 'success')
    },
  })

  const updateMutation = useMutation({
    mutationFn: async ({ id, values }: { id: string; values: UserFormValues }) => {
      const body: Record<string, unknown> = {
        name: values.name.trim(),
        role: values.role,
        jobTitle: values.jobTitle.trim() || null,
        phone: values.phone.trim() || null,
      }
      // An empty field means "keep the current password" — never send it.
      if (values.password) body.password = values.password
      return api.patch<{ user: User }>(`/api/users/${id}`, body)
    },
    onSuccess: (result, variables) => {
      setEditing(null)
      updateMutation.reset()
      void refresh()
      if (variables.values.password) {
        toast.push(t('team.updatedPasswordToast', { name: result.user.name }), 'success')
      } else {
        toast.push(t('team.updatedToast', { name: result.user.name }), 'success')
      }
    },
  })

  const toggleMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      api.patch<{ user: User }>(`/api/users/${id}`, { isActive }),
    onSuccess: (result) => {
      setToggling(null)
      toggleMutation.reset()
      setInlineError(null)
      void refresh()
      toast.push(
        t(result.user.isActive ? 'team.canSignInAgain' : 'team.cannotSignIn', { name: result.user.name }),
        'success',
      )
    },
    onError: (error) => {
      setInlineError(error instanceof Error ? error.message : t('team.updateError'))
    },
  })

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.push(t('common.copiedToClipboard', { item: label }), 'success')
    } catch {
      toast.push(t('common.clipboardBlocked'), 'error')
    }
  }

  /** Returns a dictionary key, translated where it is shown. */
  const blockReasonKey = (target: User, next: boolean): string | null => {
    if (next) return null
    if (user && target.id === user.id) return SELF_HINT
    if (activeAdmins !== null && target.role === 'admin' && activeAdmins <= 1) return LAST_ADMIN_HINT
    return null
  }
  const blockReason = (target: User, next: boolean): string | null => {
    const key = blockReasonKey(target, next)
    return key ? t(key) : null
  }

  const tabs: { id: RoleFilter; label: string; count: number }[] = [
    { id: 'all', label: t('team.tab.everyone'), count: summary.total },
    ...ROLES.map((role) => ({
      id: role as RoleFilter,
      label: roleLabel(role),
      count: summary[role],
    })),
  ]

  const statusCell = (person: User) =>
    person.isActive ? (
      <Badge className="border-emerald-500/25 bg-emerald-500/10 text-emerald-300" dot>
        {t('team.badgeActive')}
      </Badge>
    ) : (
      <Badge className="border-edge bg-overlay text-faint" dot>
        {t('team.badgeInactive')}
      </Badge>
    )

  const lastSeen = (person: User) => (
    <span className="text-xs text-muted" title={person.lastLoginAt ? formatDate(person.lastLoginAt) : t('team.neverSignedIn')}>
      {person.lastLoginAt ? formatRelative(person.lastLoginAt) : t('team.neverSignedIn')}
    </span>
  )

  const rowActions = (person: User, layout: 'row' | 'stacked') => {
    const next = !person.isActive
    const blocked = blockReason(person, next)
    if (layout === 'stacked') {
      return (
        <div className="grid grid-cols-2 gap-2 border-t border-edge pt-3">
          <Button size="sm" icon={<Icon path={iconPaths.pencil} />} onClick={() => setEditing(person)}>
            {t('team.edit')}
          </Button>
          <Button
            size="sm"
            icon={<Icon path={iconPaths.power} />}
            onClick={() => setToggling({ user: person, next })}
          >
            {t(next ? 'team.activate' : 'team.deactivate')}
          </Button>
          <Button
            size="sm"
            className="col-span-2"
            icon={<Icon path={iconPaths.copy} />}
            onClick={() => void copyText(person.email, 'Email')}
          >
            {t('team.copyEmail')}
          </Button>
        </div>
      )
    }
    return (
      <div className="flex items-center justify-end gap-0.5">
        <button
          type="button"
          title={t('team.copyEmailAria')}
          aria-label={t('team.copyEmailAria')}
          onClick={() => void copyText(person.email, 'Email')}
          className="inline-flex size-9 items-center justify-center rounded-lg text-faint transition-colors hover:bg-raised hover:text-ink"
        >
          <Icon path={iconPaths.copy} />
        </button>
        <button
          type="button"
          title={t('team.editAria')}
          aria-label={t('team.editAria')}
          onClick={() => setEditing(person)}
          className="inline-flex size-9 items-center justify-center rounded-lg text-faint transition-colors hover:bg-raised hover:text-ink"
        >
          <Icon path={iconPaths.pencil} />
        </button>
        <button
          type="button"
          title={blocked ?? t(next ? 'team.activateAccount' : 'team.deactivateAccount')}
          aria-label={t(next ? 'team.activateAccount' : 'team.deactivateAccount')}
          onClick={() => setToggling({ user: person, next })}
          className={cn(
            'inline-flex size-9 items-center justify-center rounded-lg text-faint transition-colors hover:bg-raised',
            next ? 'hover:text-emerald-300' : 'hover:text-rose-300',
          )}
        >
          <Icon path={iconPaths.power} />
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('team.title')}
        subtitle={
          <span className="text-muted">
            {t('team.subtitle', { matching: search ? t('team.subtitleMatching') : '' })}
          </span>
        }
        action={
          <Button
            variant="primary"
            icon={<Icon path={iconPaths.plus} />}
            onClick={() => {
              createMutation.reset()
              setCreating(true)
            }}
          >
            {t('team.addUser')}
          </Button>
        }
      />

      {inlineError ? (
        <div className="flex items-start gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
          <span className="mt-0.5 size-1.5 shrink-0 rounded-full bg-rose-400" />
          <p className="flex-1">{inlineError}</p>
          <button
            type="button"
            onClick={() => setInlineError(null)}
            className="rounded-lg px-2 py-0.5 text-xs text-rose-200/80 hover:text-rose-100"
          >
            {t('common.dismiss')}
          </button>
        </div>
      ) : null}

      {created ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3">
          <Avatar name={created.name} hue={created.avatarHue} size="sm" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-emerald-100">
              {t('team.created.canSignInAs', { name: created.name, role: roleLabel(created.role) })}
            </p>
            <p className="truncate font-mono text-xs text-emerald-200/80">
              {t('team.created.sendPassword', { email: created.email })}
            </p>
          </div>
          <Button size="sm" icon={<Icon path={iconPaths.copy} />} onClick={() => void copyText(created.email, 'Email')}>
            {t('team.copyEmail')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setCreated(null)}>
            {t('common.dismiss')}
          </Button>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label={t('team.stat.total')}
          value={summary.total}
          hint={t(search ? 'team.stat.matchingSearch' : 'team.stat.allAccounts')}
          tone="brand"
        />
        <Stat
          label={t('team.stat.admin')}
          value={summary.admin}
          hint={
            activeAdmins === null ? t('team.stat.matchingSearch') : t('team.stat.activeCount', { count: activeAdmins })
          }
          tone={activeAdmins === null ? 'default' : activeAdmins > 0 ? 'pass' : 'fail'}
        />
        <Stat
          label={t('team.stat.inspector')}
          value={summary.inspector}
          hint={t('team.stat.managers', { count: summary.manager })}
        />
        <Stat
          label={t('team.stat.active')}
          value={summary.active}
          hint={
            summary.total - summary.active > 0
              ? t('team.stat.blockedCount', { count: summary.total - summary.active })
              : t('team.stat.everyoneCanSignIn')
          }
          tone={summary.total - summary.active > 0 ? 'warn' : 'pass'}
        />
      </div>

      <Card>
        <CardHeader
          title={t('team.cardTitle')}
          subtitle={t('team.cardSubtitle')}
          action={<span className="num text-[11px] text-faint">{t('sites.shown', { count: visible.length })}</span>}
        />

        <div className="space-y-3 border-b border-edge p-4">
          <Input
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder={t('team.searchPlaceholder')}
            aria-label={t('team.searchAria')}
            inputMode="search"
          />
          <Tabs tabs={tabs} value={roleFilter} onChange={setRoleFilter} />
        </div>

        {isLoading ? (
          <div className="divide-y divide-edge">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="flex items-center gap-3 px-5 py-4">
                <Skeleton className="size-9 shrink-0 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3.5 w-1/3" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
                <Skeleton className="hidden h-5 w-20 sm:block" />
                <Skeleton className="hidden h-3 w-16 sm:block" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="m-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3">
            <p className="text-sm text-rose-100">{t('team.loadError', { message: error.message })}</p>
            <Button size="sm" className="mt-3" onClick={() => void refetch()}>
              {t('common.tryAgain')}
            </Button>
          </div>
        ) : visible.length === 0 ? (
          <EmptyState
            title={t(search || roleFilter !== 'all' ? 'team.empty.nobody' : 'team.empty.none')}
            description={t(search || roleFilter !== 'all' ? 'team.empty.nobodyBody' : 'team.empty.noneBody')}
            action={
              search || roleFilter !== 'all' ? (
                <Button
                  onClick={() => {
                    setSearchInput('')
                    setRoleFilter('all')
                  }}
                >
                  {t('common.clearFilters')}
                </Button>
              ) : (
                <Button variant="primary" onClick={() => setCreating(true)}>
                  {t('team.addUser')}
                </Button>
              )
            }
          />
        ) : (
          <>
            {/* Desktop: table */}
            <table className="hidden w-full table-fixed lg:table">
              <thead className="border-b border-edge text-[11px] text-faint uppercase">
                <tr>
                  <th className="w-[32%] px-5 py-3 text-start font-medium">{t('team.col.user')}</th>
                  <th className="w-[14%] px-5 py-3 text-start font-medium">{t('team.col.role')}</th>
                  <th className="w-[16%] px-5 py-3 text-start font-medium">{t('team.col.jobTitle')}</th>
                  <th className="w-[14%] px-5 py-3 text-start font-medium">{t('team.col.lastSeen')}</th>
                  <th className="w-[10%] px-5 py-3 text-start font-medium">{t('team.col.status')}</th>
                  <th className="w-[14%] px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {visible.map((person) => (
                  <tr key={person.id} className="transition-colors hover:bg-raised/40">
                    <td className="px-5 py-3.5">
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar name={person.name} hue={person.avatarHue} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium text-ink">{person.name}</span>
                            {user && person.id === user.id ? (
                              <Badge className="border-brand/30 bg-brand/15 text-brand">{t('team.badgeYou')}</Badge>
                            ) : null}
                          </div>
                          <p className="truncate text-[11px] text-faint">{person.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <RoleBadge role={person.role} />
                    </td>
                    <td className="px-5 py-3.5 text-xs text-muted">
                      <span className="truncate">{person.jobTitle ?? '—'}</span>
                    </td>
                    <td className="px-5 py-3.5">{lastSeen(person)}</td>
                    <td className="px-5 py-3.5">{statusCell(person)}</td>
                    <td className="px-3 py-3.5">{rowActions(person, 'row')}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Mobile: stacked cards */}
            <ul className="divide-y divide-edge lg:hidden">
              {visible.map((person) => (
                <li key={person.id} className="space-y-3 p-4">
                  <div className="flex items-start gap-3">
                    <Avatar name={person.name} hue={person.avatarHue} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium text-ink">{person.name}</span>
                        <RoleBadge role={person.role} />
                        {statusCell(person)}
                      </div>
                      <p className="truncate text-xs text-faint">{person.email}</p>
                      <p className="mt-0.5 truncate text-[11px] text-muted">
                        {person.jobTitle ?? t('team.noJobTitle')} · {lastSeen(person)}
                      </p>
                    </div>
                  </div>
                  {rowActions(person, 'stacked')}
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      {creating ? (
        <UserFormModal
          mode="create"
          busy={createMutation.isPending}
          error={createMutation.isError ? createMutation.error : null}
          fieldErrors={createMutation.error instanceof ApiError ? createMutation.error.fieldErrors() : {}}
          onSubmit={(values) => createMutation.mutate(values)}
          onClose={() => {
            createMutation.reset()
            setCreating(false)
          }}
        />
      ) : null}

      {editing ? (
        <UserFormModal
          mode="edit"
          initial={{
            name: editing.name,
            email: editing.email,
            password: '',
            role: editing.role,
            jobTitle: editing.jobTitle ?? '',
            phone: editing.phone ?? '',
          }}
          currentActive={editing.isActive}
          busy={updateMutation.isPending}
          error={updateMutation.isError ? updateMutation.error : null}
          fieldErrors={updateMutation.error instanceof ApiError ? updateMutation.error.fieldErrors() : {}}
          onSubmit={(values) => updateMutation.mutate({ id: editing.id, values })}
          onClose={() => {
            updateMutation.reset()
            setEditing(null)
          }}
        />
      ) : null}

      {toggling ? (
        <Modal
          open
          onClose={() => setToggling(null)}
          size="sm"
          title={t(toggling.next ? 'team.activateAccount' : 'team.deactivateAccount')}
          description={toggling.user.name}
          footer={
            <>
              <Button variant="ghost" onClick={() => setToggling(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant={toggling.next ? 'success' : 'danger'}
                disabled={blockReason(toggling.user, toggling.next) !== null}
                loading={toggleMutation.isPending}
                onClick={() => toggleMutation.mutate({ id: toggling.user.id, isActive: toggling.next })}
              >
                {t(toggling.next ? 'team.activate' : 'team.deactivate')}
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">
            {t(toggling.next ? 'team.modal.activateBody' : 'team.modal.deactivateBody', {
              name: toggling.user.name,
            })}
          </p>
          {blockReason(toggling.user, toggling.next) ? (
            <p className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              {blockReason(toggling.user, toggling.next)}
            </p>
          ) : null}
          {toggleMutation.isError ? (
            <p className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {toggleMutation.error instanceof Error
                ? toggleMutation.error.message
                : t('team.updateError')}
            </p>
          ) : null}
        </Modal>
      ) : null}
    </div>
  )
}

function UserFormModal({
  mode,
  initial,
  currentActive,
  busy,
  error,
  fieldErrors,
  onSubmit,
  onClose,
}: {
  mode: 'create' | 'edit'
  initial?: UserFormValues
  currentActive?: boolean
  busy: boolean
  error: Error | null
  fieldErrors: Record<string, string>
  onSubmit: (values: UserFormValues) => void
  onClose: () => void
}) {
  const [values, setValues] = useState<UserFormValues>(
    initial ?? {
      name: '',
      email: '',
      password: '',
      role: 'inspector',
      jobTitle: '',
      phone: '',
    },
  )
  const [touched, setTouched] = useState(false)
  const { t } = useI18n()

  const set = (patch: Partial<UserFormValues>) => setValues((current) => ({ ...current, ...patch }))

  const validate = (): Record<string, string> => {
    const errors: Record<string, string> = {}
    if (values.name.trim().length < 2) errors.name = t('team.nameRequired')
    if (mode === 'create') {
      if (!emailPattern.test(values.email.trim())) errors.email = t('team.emailInvalid')
      const problems = passwordProblems(values.password)
      if (problems.length > 0) errors.password = t('team.passwordNeeds', { problems: problems.join(', ') })
    } else if (values.password) {
      const problems = passwordProblems(values.password)
      if (problems.length > 0) errors.password = t('team.passwordNeeds', { problems: problems.join(', ') })
    }
    return errors
  }

  const localErrors = touched ? validate() : {}
  const errors: Record<string, string> = { ...localErrors, ...fieldErrors }
  const close = () => {
    if (!busy) onClose()
  }

  const submit = (event?: FormEvent) => {
    event?.preventDefault()
    setTouched(true)
    if (Object.keys(validate()).length > 0) return
    onSubmit(values)
  }

  const passwordHint = t(mode === 'create' ? 'team.modal.passwordHintCreate' : 'team.modal.passwordHintEdit')

  const fields: ReactNode = (
    <>
      {error ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error.message}
        </p>
      ) : null}

      <Field label={t('team.modal.fullName')} required error={errors.name}>
        <Input
          value={values.name}
          onChange={(event) => set({ name: event.target.value })}
          placeholder="Anna Kowalska"
          autoComplete="off"
          autoFocus
        />
      </Field>

      {mode === 'create' ? (
        <Field label={t('team.modal.workEmail')} required error={errors.email} hint={t('team.modal.workEmailHint')}>
          <Input
            type="email"
            inputMode="email"
            value={values.email}
            onChange={(event) => set({ email: event.target.value })}
            placeholder="anna@company.com"
            autoComplete="off"
          />
        </Field>
      ) : (
        <Field label={t('team.modal.workEmail')} hint={t('team.modal.workEmailLockedHint')}>
          <Input value={values.email} disabled readOnly />
        </Field>
      )}

      <Field
        label={t(mode === 'create' ? 'team.modal.passwordCreate' : 'team.modal.passwordEdit')}
        required={mode === 'create'}
        error={errors.password}
        hint={passwordHint}
      >
        <Input
          type="password"
          value={values.password}
          onChange={(event) => set({ password: event.target.value })}
          placeholder={mode === 'create' ? '••••••••' : t('team.modal.passwordUnchanged')}
          autoComplete="new-password"
          spellCheck={false}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('team.modal.role')} required>
          <Select
            value={values.role}
            onChange={(event) => set({ role: event.target.value as Role })}
          >
            {ROLES.map((role) => (
              <option key={role} value={role}>
                {roleLabel(role)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('team.modal.jobTitle')}>
          <Input
            value={values.jobTitle}
            onChange={(event) => set({ jobTitle: event.target.value })}
            placeholder={t('team.modal.jobTitlePlaceholder')}
            autoComplete="off"
          />
        </Field>
      </div>

      <Field label={t('team.modal.phone')} hint={t('team.modal.phoneHint')}>
        <Input
          type="tel"
          inputMode="tel"
          value={values.phone}
          onChange={(event) => set({ phone: event.target.value })}
          placeholder="+48 500 000 000"
          autoComplete="off"
        />
      </Field>

      {mode === 'edit' ? (
        <p className="rounded-xl border border-edge bg-raised px-3 py-2.5 text-xs text-muted">
          {t('team.modal.statusPrefix')}{' '}
          <span className={currentActive ? 'text-emerald-300' : 'text-faint'}>
            {t(currentActive ? 'team.modal.statusActive' : 'team.modal.statusInactive')}
          </span>
          {t('team.modal.statusNote')}
        </p>
      ) : null}
    </>
  )

  return (
    <Modal
      open
      onClose={close}
      title={t(mode === 'create' ? 'team.modal.createTitle' : 'team.modal.editTitle')}
      description={t(mode === 'create' ? 'team.modal.createDescription' : 'team.modal.editDescription')}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => submit()}>
            {t(mode === 'create' ? 'team.addUser' : 'team.modal.saveChanges')}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        {fields}
      </form>
    </Modal>
  )
}
