import { QueryClient } from '@tanstack/react-query'
import { ApiError } from './api'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => {
        // Never retry auth or validation errors; do retry transient ones.
        if (error instanceof ApiError && (error.status === 401 || error.status === 403 || error.status === 0)) {
          return false
        }
        return failureCount < 2
      },
    },
    mutations: { retry: false },
  },
})

export const queryKeys = {
  me: ['me'] as const,
  status: ['auth', 'status'] as const,
  dashboard: ['dashboard'] as const,
  sites: (params?: unknown) => ['sites', params ?? {}] as const,
  site: (id: string) => ['sites', 'detail', id] as const,
  siteQr: (id: string) => ['sites', 'qr', id] as const,
  templates: (params?: unknown) => ['templates', params ?? {}] as const,
  template: (id: string) => ['templates', 'detail', id] as const,
  templateQr: (id: string) => ['templates', 'qr', id] as const,
  inspections: (params?: unknown) => ['inspections', params ?? {}] as const,
  inspection: (id: string) => ['inspections', 'detail', id] as const,
  issues: (params?: unknown) => ['issues', params ?? {}] as const,
  issue: (id: string) => ['issues', 'detail', id] as const,
  myActions: ['issues', 'my-actions'] as const,
  users: (params?: unknown) => ['users', params ?? {}] as const,
  audit: (params?: unknown) => ['audit', params ?? {}] as const,

  /* Enterprise surface. Every one of these is tenant-scoped, so a switch in
   * `lib/tenant.ts` clears the whole cache rather than these keys alone. */
  instancesMine: ['organizations', 'mine'] as const,
  orgCurrent: ['organizations', 'current'] as const,
  orgUsage: ['organizations', 'current', 'usage'] as const,
  orgMembers: ['organizations', 'current', 'members'] as const,
  orgAuditChain: ['organizations', 'current', 'audit', 'chain'] as const,
  platformList: ['platform', 'list'] as const,
  platformStats: ['platform', 'stats'] as const,
  platformJobs: ['platform', 'jobs'] as const,
  platformInstance: (id: string) => ['platform', 'instance', id] as const,
  mfaFactors: ['mfa', 'factors'] as const,
  ssoConfig: ['sso', 'config'] as const,
  tokens: ['tokens'] as const,
  webhooks: ['webhooks'] as const,
  webhookEvents: ['webhooks', 'events'] as const,
  webhookDeliveries: ['webhooks', 'deliveries'] as const,
  schedules: ['schedules'] as const,
}
