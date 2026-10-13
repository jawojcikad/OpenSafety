import type {
  answers,
  auditLog,
  comments,
  inspections,
  issues,
  sites,
  templates,
  users,
} from '../db/schema'

export type UserRow = typeof users.$inferSelect
export type SiteRow = typeof sites.$inferSelect
export type TemplateRow = typeof templates.$inferSelect
export type InspectionRow = typeof inspections.$inferSelect
export type AnswerRow = typeof answers.$inferSelect
export type IssueRow = typeof issues.$inferSelect
export type CommentRow = typeof comments.$inferSelect
export type AuditRow = typeof auditLog.$inferSelect

export const iso = (value: Date | null | undefined): string | null =>
  value ? new Date(value).toISOString() : null

export const isoRequired = (value: Date): string => new Date(value).toISOString()

export function serializeUser(row: UserRow) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    jobTitle: row.jobTitle,
    phone: row.phone,
    avatarHue: row.avatarHue,
    isActive: row.isActive,
    lastLoginAt: iso(row.lastLoginAt),
    createdAt: isoRequired(row.createdAt),
  }
}

/** Public projection used when a user is embedded in a list/row. */
export function serializeUserBrief(row: Pick<UserRow, 'id' | 'name' | 'email' | 'role' | 'avatarHue' | 'jobTitle'>) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    avatarHue: row.avatarHue,
    jobTitle: row.jobTitle,
  }
}

export function serializeSite(row: SiteRow, stats?: { inspections: number; openIssues: number; compliance: number | null }) {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    address: row.address,
    region: row.region,
    contactName: row.contactName,
    notes: row.notes,
    qrToken: row.qrToken,
    isActive: row.isActive,
    createdAt: isoRequired(row.createdAt),
    stats: stats
      ? { inspections: stats.inspections, openIssues: stats.openIssues, compliance: stats.compliance }
      : undefined,
  }
}

export function serializeTemplateSummary(
  row: TemplateRow,
  extra?: { createdByName?: string | null },
) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    category: row.category,
    version: row.version,
    isArchived: row.isArchived,
    itemCount: row.itemCount,
    criticalCount: row.criticalCount,
    timesUsed: row.timesUsed,
    qrToken: row.qrToken,
    createdBy: row.createdBy,
    createdByName: extra?.createdByName ?? null,
    createdAt: isoRequired(row.createdAt),
    updatedAt: isoRequired(row.updatedAt),
  }
}

export interface InspectionNames {
  siteName?: string | null
  siteCode?: string | null
  templateName?: string | null
  inspectorName?: string | null
  assigneeName?: string | null
  issueCount?: number
}

export function serializeInspection(row: InspectionRow, names: InspectionNames = {}) {
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    status: row.status,
    progress: row.progress,
    answeredCount: row.answeredCount,
    itemCount: row.itemCount,
    score: row.score,
    maxScore: row.maxScore,
    compliancePct: row.compliancePct,
    hasCriticalFail: row.hasCriticalFail,
    notes: row.notes,
    templateId: row.templateId,
    templateVersion: row.templateVersion,
    siteId: row.siteId,
    siteName: names.siteName ?? null,
    siteCode: names.siteCode ?? null,
    inspectorId: row.inspectorId,
    inspectorName: names.inspectorName ?? null,
    assigneeId: row.assigneeId,
    assigneeName: names.assigneeName ?? null,
    issueCount: names.issueCount ?? 0,
    scheduledFor: iso(row.scheduledFor),
    startedAt: isoRequired(row.startedAt),
    submittedAt: iso(row.submittedAt),
    closedAt: iso(row.closedAt),
    durationSec: row.durationSec,
    createdAt: isoRequired(row.createdAt),
    updatedAt: isoRequired(row.updatedAt),
  }
}

export function serializeAnswer(row: AnswerRow) {
  return {
    id: row.id,
    itemId: row.itemId,
    value: row.value,
    compliant: row.compliant,
    na: row.na,
    note: row.note,
    photoIds: row.photoIds ?? [],
    clientUpdatedAt: isoRequired(row.clientUpdatedAt),
    updatedAt: isoRequired(row.updatedAt),
  }
}

export interface IssueNames {
  siteName?: string | null
  assigneeName?: string | null
  createdByName?: string | null
  inspectionCode?: string | null
  commentCount?: number
}

export function serializeIssue(row: IssueRow, names: IssueNames = {}) {
  const now = Date.now()
  const due = row.dueDate?.getTime() ?? null
  const openish = row.status === 'open' || row.status === 'in_progress' || row.status === 'blocked'
  const isOverdue = Boolean(openish && due !== null && due < now)

  return {
    id: row.id,
    code: row.code,
    title: row.title,
    description: row.description,
    severity: row.severity,
    status: row.status,
    category: row.category,
    prompt: row.prompt,
    photoIds: row.photoIds ?? [],
    siteId: row.siteId,
    siteName: names.siteName ?? null,
    inspectionId: row.inspectionId,
    inspectionCode: names.inspectionCode ?? null,
    assigneeId: row.assigneeId,
    assigneeName: names.assigneeName ?? null,
    createdBy: row.createdBy,
    createdByName: names.createdByName ?? null,
    commentCount: names.commentCount ?? 0,
    dueDate: iso(row.dueDate),
    isOverdue,
    daysOpen: Math.max(0, Math.floor((now - row.createdAt.getTime()) / 86_400_000)),
    rootCause: row.rootCause,
    immediateAction: row.immediateAction,
    resolutionNote: row.resolutionNote,
    resolvedAt: iso(row.resolvedAt),
    verifiedAt: iso(row.verifiedAt),
    verifiedBy: row.verifiedBy,
    closedAt: iso(row.closedAt),
    createdAt: isoRequired(row.createdAt),
    updatedAt: isoRequired(row.updatedAt),
  }
}

export function serializeComment(row: CommentRow, user?: { name: string; avatarHue: number } | null) {
  return {
    id: row.id,
    issueId: row.issueId,
    userId: row.userId,
    userName: user?.name ?? 'Unknown',
    userHue: user?.avatarHue ?? 210,
    body: row.body,
    kind: row.kind,
    createdAt: isoRequired(row.createdAt),
  }
}

export function serializeAuditEntry(row: AuditRow) {
  return {
    id: row.id,
    at: isoRequired(row.at),
    actorName: row.actorName,
    userId: row.userId,
    action: row.action,
    entity: row.entity,
    entityId: row.entityId,
    summary: row.summary,
    meta: row.meta ?? null,
  }
}
