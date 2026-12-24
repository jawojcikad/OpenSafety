/** Mirrors the server serializers in server/src/lib/serialize.ts. */

export type Role = 'admin' | 'manager' | 'inspector' | 'viewer'
export type ItemType = 'yesno' | 'rating' | 'choice' | 'number' | 'text' | 'date' | 'photo' | 'signature'
export type InspectionStatus = 'draft' | 'in_progress' | 'submitted' | 'closed'
export type Severity = 'low' | 'medium' | 'high' | 'critical'
export type IssueStatus = 'open' | 'in_progress' | 'blocked' | 'resolved' | 'closed' | 'not_required'
export type AnswerValue = boolean | number | string | string[] | null

export interface AuthUser {
  id: string
  email: string
  name: string
  role: Role
  jobTitle: string | null
  avatarHue: number
  /**
   * `/api/auth/me` returns the tenancy principal, which has already resolved
   * `user.locale || org.locale` and `user.timezone || org.timezone`
   * (see server/src/middleware/tenancy.ts). Present only on that endpoint, so
   * the locale engine treats it as optional.
   */
  locale?: string | null
  timezone?: string | null
  /**
   * Control-plane operator rights. `/api/auth/me` returns the tenancy principal,
   * which carries it; the login response is the narrower public user projection
   * and does not, so it is optional here.
   */
  isPlatformAdmin?: boolean
  /** Fine-grained permissions resolved for the current instance membership. */
  permissions?: string[]
}

export interface Permissions {
  manageUsers: boolean
  manageTemplates: boolean
  manageSites: boolean
  verifyActions: boolean
}

export interface Site {
  id: string
  name: string
  code: string
  address: string | null
  region: string | null
  contactName: string | null
  notes: string | null
  qrToken: string
  isActive: boolean
  createdAt: string
  stats?: { inspections: number; openIssues: number; compliance: number | null }
}

export interface User {
  id: string
  email: string
  name: string
  role: Role
  jobTitle: string | null
  phone: string | null
  avatarHue: number
  isActive: boolean
  lastLoginAt: string | null
  createdAt: string
}

export interface TemplateItem {
  id: string
  sectionId: string
  prompt: string
  guidance: string | null
  type: ItemType
  required: boolean
  allowNa: boolean
  weight: number
  critical: boolean
  minPass: number | null
  maxValue: number | null
  options: string[] | null
  passOptions: string[] | null
  order: number
}

export interface TemplateSection {
  id: string
  title: string
  description: string | null
  order: number
  items: TemplateItem[]
}

export interface TemplateSummary {
  id: string
  name: string
  description: string | null
  category: string | null
  version: number
  isArchived: boolean
  itemCount: number
  criticalCount: number
  timesUsed: number
  qrToken: string | null
  createdBy: string | null
  createdByName: string | null
  createdAt: string
  updatedAt: string
}

/** The frozen copy of a template stored on an inspection. */
export interface SnapshotItem {
  id: string
  prompt: string
  guidance?: string | null
  type: ItemType
  required: boolean
  allowNa: boolean
  weight: number
  critical: boolean
  minPass?: number | null
  maxValue?: number | null
  options?: string[] | null
  passOptions?: string[] | null
}

export interface SnapshotSection {
  id: string
  title: string
  description?: string | null
  items: SnapshotItem[]
}

export interface InspectionSnapshot {
  templateId: string
  templateName: string
  templateVersion: number
  category?: string | null
  sections: SnapshotSection[]
}

export interface Inspection {
  id: string
  code: string
  title: string
  status: InspectionStatus
  progress: number
  answeredCount: number
  itemCount: number
  score: number | null
  maxScore: number | null
  compliancePct: number | null
  hasCriticalFail: boolean
  notes: string | null
  templateId: string
  templateName: string | null
  templateVersion: number
  siteId: string
  siteName: string | null
  siteCode: string | null
  inspectorId: string
  inspectorName: string | null
  assigneeId: string | null
  assigneeName: string | null
  issueCount: number
  scheduledFor: string | null
  startedAt: string
  submittedAt: string | null
  closedAt: string | null
  durationSec: number | null
  createdAt: string
  updatedAt: string
  snapshot?: InspectionSnapshot
}

export interface Answer {
  id: string
  itemId: string
  value: AnswerValue
  compliant: boolean | null
  na: boolean
  note: string | null
  photoIds: string[]
  clientUpdatedAt: string
  updatedAt: string
}

export interface Issue {
  id: string
  code: string
  title: string
  description: string | null
  severity: Severity
  status: IssueStatus
  category: string | null
  prompt: string | null
  photoIds: string[]
  siteId: string
  siteName: string | null
  inspectionId: string | null
  inspectionCode: string | null
  assigneeId: string | null
  assigneeName: string | null
  createdBy: string
  createdByName: string | null
  commentCount: number
  dueDate: string | null
  isOverdue: boolean
  daysOpen: number
  rootCause: string | null
  immediateAction: string | null
  resolutionNote: string | null
  resolvedAt: string | null
  verifiedAt: string | null
  verifiedBy: string | null
  closedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface Comment {
  id: string
  issueId: string
  userId: string
  userName: string
  userHue: number
  body: string
  kind: 'comment' | 'status_change' | 'assignment'
  createdAt: string
}

export interface AuditEntry {
  id: string
  at: string
  actorName: string
  userId: string | null
  action: string
  entity: string
  entityId: string | null
  summary: string
  meta: Record<string, unknown> | null
}

export interface Dashboard {
  kpis: {
    openIssues: number
    overdue: number
    criticalOpen: number
    myOpen: number
    inspectionsThisWeek: number
    inspectionsThisMonth: number
    totalInspections: number
    totalSubmitted: number
    criticalFailures: number
    avgCompliance: number | null
    liveConnections: number
  }
  bySeverity: { severity: Severity; total: number }[]
  byStatus: { status: IssueStatus; total: number }[]
  bySite: {
    siteId: string
    siteName: string
    inspections: number
    avgCompliance: number | null
    criticalFails: number
  }[]
  trend: { day: string; total: number; avgCompliance: number | null; criticalFails: number }[]
  recentInspections: Inspection[]
  recentIssues: Issue[]
  activity: AuditEntry[]
}

export interface Paginated<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

export interface ApiErrorBody {
  error: {
    code: string
    message: string
    details?: unknown
    requestId?: string
  }
}
