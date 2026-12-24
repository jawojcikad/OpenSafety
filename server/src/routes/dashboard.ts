import { Hono } from 'hono'
import { and, asc, count, desc, eq, gte, inArray, isNotNull, lte, ne, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { db } from '../db/client'
import { auditLog, inspections, issues, sites, users } from '../db/schema'
import { countWhereTrue, dateTrunc } from '../db/dialect'
import { serializeAuditEntry, serializeInspection, serializeIssue } from '../lib/serialize'
import { requireAuth, requirePermission } from '../middleware/auth'
import { subscriberCount } from '../lib/sse'
import type { AppEnv } from '../types'

const routes = new Hono<AppEnv>()
routes.use('*', requireAuth)

const assigneeUser = alias(users, 'assignee_user')
const OPEN_STATES = ['open', 'in_progress', 'blocked'] as const

const startOfDay = (offsetDays = 0): Date => {
  const date = new Date()
  date.setHours(0, 0, 0, 0)
  date.setDate(date.getDate() - offsetDays)
  return date
}

routes.get('/', requirePermission('report:read'), async (c) => {
  const actor = c.get('user')
  const orgId = c.get('org').id
  const now = new Date()
  const weekAgo = startOfDay(6)
  const monthAgo = startOfDay(29)

  const [
    openTotals,
    overdueTotals,
    criticalOpen,
    myOpen,
    weekStats,
    monthStats,
    severityRows,
    statusRows,
    siteRows,
    trendRows,
    recentInspections,
    recentIssues,
    activity,
    totals,
  ] = await Promise.all([
    db
      .select({ value: count(issues.id) })
      .from(issues)
      .where(and(eq(issues.orgId, orgId), inArray(issues.status, [...OPEN_STATES]))),
    db
      .select({ value: count(issues.id) })
      .from(issues)
      .where(
        and(
          eq(issues.orgId, orgId),
          inArray(issues.status, [...OPEN_STATES]),
          isNotNull(issues.dueDate),
          lte(issues.dueDate, now),
        ),
      ),
    db
      .select({ value: count(issues.id) })
      .from(issues)
      .where(and(eq(issues.orgId, orgId), inArray(issues.status, [...OPEN_STATES]), eq(issues.severity, 'critical'))),
    db
      .select({ value: count(issues.id) })
      .from(issues)
      .where(and(eq(issues.orgId, orgId), inArray(issues.status, [...OPEN_STATES]), eq(issues.assigneeId, actor.id))),
    db
      .select({ value: count(inspections.id) })
      .from(inspections)
      .where(and(eq(inspections.orgId, orgId), ne(inspections.status, 'draft'), gte(inspections.startedAt, weekAgo))),
    db
      .select({ value: count(inspections.id) })
      .from(inspections)
      .where(and(eq(inspections.orgId, orgId), ne(inspections.status, 'draft'), gte(inspections.startedAt, monthAgo))),
    db
      .select({ severity: issues.severity, total: count(issues.id) })
      .from(issues)
      .where(and(eq(issues.orgId, orgId), inArray(issues.status, [...OPEN_STATES])))
      .groupBy(issues.severity),
    db
      .select({ status: issues.status, total: count(issues.id) })
      .from(issues)
      .where(eq(issues.orgId, orgId))
      .groupBy(issues.status),
    db
      .select({
        siteId: sites.id,
        siteName: sites.name,
        inspections: count(inspections.id),
        avgCompliance: sql<number | null>`avg(${inspections.compliancePct})`,
        criticalFails: sql<number>`${countWhereTrue(inspections.hasCriticalFail)}`,
      })
      .from(sites)
      .leftJoin(
        inspections,
        and(
          eq(inspections.siteId, sites.id),
          eq(inspections.orgId, orgId),
          ne(inspections.status, 'draft'),
        ),
      )
      .where(eq(sites.orgId, orgId))
      .groupBy(sites.id)
      .orderBy(desc(sql`count(${inspections.id})`))
      .limit(8),
    // 14-day daily trend of compliance and volume.
    db
      .select({
        day: sql<string>`${dateTrunc('day', inspections.startedAt)}`,
        total: count(inspections.id),
        avgCompliance: sql<number | null>`avg(${inspections.compliancePct})`,
        criticalFails: sql<number>`${countWhereTrue(inspections.hasCriticalFail)}`,
      })
      .from(inspections)
      .where(
        and(
          eq(inspections.orgId, orgId),
          ne(inspections.status, 'draft'),
          gte(inspections.startedAt, startOfDay(13)),
        ),
      )
      .groupBy(dateTrunc('day', inspections.startedAt))
      .orderBy(dateTrunc('day', inspections.startedAt)),
    db
      .select({ inspection: inspections, site: sites, inspector: users })
      .from(inspections)
      .innerJoin(sites, eq(inspections.siteId, sites.id))
      .innerJoin(users, eq(inspections.inspectorId, users.id))
      .where(eq(inspections.orgId, orgId))
      .orderBy(desc(inspections.startedAt))
      .limit(6),
    db
      .select({ issue: issues, site: sites, assignee: assigneeUser })
      .from(issues)
      .innerJoin(sites, eq(issues.siteId, sites.id))
      .leftJoin(assigneeUser, eq(issues.assigneeId, assigneeUser.id))
      .where(and(eq(issues.orgId, orgId), inArray(issues.status, [...OPEN_STATES])))
      .orderBy(desc(issues.createdAt))
      .limit(6),
    db
      .select()
      .from(auditLog)
      .where(eq(auditLog.orgId, orgId))
      .orderBy(desc(auditLog.at))
      .limit(12),
    db
      .select({
        inspections: count(inspections.id),
        avgCompliance: sql<number | null>`avg(${inspections.compliancePct})`,
        submitted: sql<number>`sum(case when ${inspections.submittedAt} is not null then 1 else 0 end)`,
        criticalFails: sql<number>`${countWhereTrue(inspections.hasCriticalFail)}`,
      })
      .from(inspections)
      .where(and(eq(inspections.orgId, orgId), ne(inspections.status, 'draft'))),
  ])

  const totalInspections = totals[0]?.inspections ?? 0
  const avgCompliance =
    totals[0]?.avgCompliance === null || totals[0]?.avgCompliance === undefined
      ? null
      : Math.round(totals[0].avgCompliance * 10) / 10

  return c.json({
    kpis: {
      openIssues: openTotals[0]?.value ?? 0,
      overdue: overdueTotals[0]?.value ?? 0,
      criticalOpen: criticalOpen[0]?.value ?? 0,
      myOpen: myOpen[0]?.value ?? 0,
      inspectionsThisWeek: weekStats[0]?.value ?? 0,
      inspectionsThisMonth: monthStats[0]?.value ?? 0,
      totalInspections,
      totalSubmitted: totals[0]?.submitted ?? 0,
      criticalFailures: totals[0]?.criticalFails ?? 0,
      avgCompliance,
      liveConnections: subscriberCount(),
    },
    bySeverity: severityRows,
    byStatus: statusRows,
    bySite: siteRows.map((row) => ({
      siteId: row.siteId,
      siteName: row.siteName,
      inspections: row.inspections,
      avgCompliance:
        row.avgCompliance === null || row.avgCompliance === undefined
          ? null
          : Math.round(row.avgCompliance * 10) / 10,
      criticalFails: row.criticalFails,
    })),
    trend: trendRows.map((row) => ({
      day: row.day,
      total: row.total,
      avgCompliance:
        row.avgCompliance === null || row.avgCompliance === undefined
          ? null
          : Math.round(row.avgCompliance * 10) / 10,
      criticalFails: row.criticalFails,
    })),
    recentInspections: recentInspections.map((row) =>
      serializeInspection(row.inspection, {
        siteName: row.site.name,
        siteCode: row.site.code,
        inspectorName: row.inspector.name,
      }),
    ),
    recentIssues: recentIssues.map((row) =>
      serializeIssue(row.issue, {
        siteName: row.site.name,
        assigneeName: row.assignee?.name ?? null,
      }),
    ),
    activity: activity.map(serializeAuditEntry),
  })
})

/** Personal work queue: my open actions, most urgent first. */
routes.get('/my-actions', requirePermission('issue:read'), async (c) => {
  const actor = c.get('user')
  const orgId = c.get('org').id
  const now = new Date()

  const rows = await db
    .select({ issue: issues, site: sites })
    .from(issues)
    .innerJoin(sites, eq(issues.siteId, sites.id))
    .where(
      and(
        eq(issues.orgId, orgId),
        inArray(issues.status, [...OPEN_STATES]),
        eq(issues.assigneeId, actor.id),
      ),
    )
    .orderBy(asc(issues.dueDate))
    .limit(50)

  return c.json({
    actions: rows.map((row) => serializeIssue(row.issue, { siteName: row.site.name })),
    overdue: rows.filter((row) => row.issue.dueDate && row.issue.dueDate.getTime() < now.getTime()).length,
  })
})

export default routes
