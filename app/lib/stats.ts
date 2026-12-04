import {
  DEFAULT_SCORING,
  isOpen,
  isSuccessful,
  LEAD_SOURCES,
  LOST_REASONS,
  NEGLECT_FIRST_CONTACT_HOURS,
  STALE_DAYS,
  type LeadSource,
  type LostReason,
  type Scoring,
} from "./constants";
import { dayKey } from "./format";
import type { Assignment, Course, FollowUp, Interaction, Lead, Sale, Staff } from "./types";

/**
 * Every number shown on the dashboards, the leaderboard and the reports is
 * computed here from database records. Pure functions: no I/O, unit-tested.
 */

// ── Periods ─────────────────────────────────────────────────────────────────
export interface DateRange {
  from: string; // yyyy-mm-dd inclusive
  to: string; // yyyy-mm-dd inclusive
}
export type Period = "day" | "week" | "month" | "all";
export type Bucket = "day" | "week" | "month";

export const ALL_TIME: DateRange = { from: "2000-01-01", to: "2999-12-31" };

export const inRange = (iso: string | null | undefined, range: DateRange) => {
  if (!iso) return false;
  const key = iso.length === 10 ? iso : dayKey(iso);
  return key >= range.from && key <= range.to;
};

export function rangeForPeriod(period: Period, now = new Date()): DateRange {
  const today = dayKey(now);
  if (period === "all") return ALL_TIME;
  if (period === "day") return { from: today, to: today };
  if (period === "week") {
    const monday = new Date(now);
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    return { from: dayKey(monday), to: today };
  }
  return { from: `${today.slice(0, 7)}-01`, to: today };
}

export function rangeForDays(days: number, now = new Date()): DateRange {
  const from = new Date(now);
  from.setDate(now.getDate() - (days - 1));
  return { from: dayKey(from), to: dayKey(now) };
}

/** The period of the same length just before `range` (for comparisons). */
export function previousRange(range: DateRange): DateRange {
  const from = new Date(`${range.from}T12:00:00`);
  const to = new Date(`${range.to}T12:00:00`);
  const days = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
  const prevTo = new Date(from);
  prevTo.setDate(from.getDate() - 1);
  const prevFrom = new Date(prevTo);
  prevFrom.setDate(prevTo.getDate() - (days - 1));
  return { from: dayKey(prevFrom), to: dayKey(prevTo) };
}

export function bucketKey(date: Date, bucket: Bucket): string {
  if (bucket === "month") return dayKey(date).slice(0, 7);
  if (bucket === "week") {
    const monday = new Date(date);
    monday.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    return dayKey(monday);
  }
  return dayKey(date);
}

/** Empty buckets covering the range, in order. */
export function emptyBuckets(range: DateRange, bucket: Bucket): string[] {
  const keys = new Set<string>();
  const cursor = new Date(`${range.from}T12:00:00`);
  const end = new Date(`${range.to}T12:00:00`);
  for (let guard = 0; cursor <= end && guard < 1200; guard++) {
    keys.add(bucketKey(cursor, bucket));
    cursor.setDate(cursor.getDate() + 1);
  }
  return [...keys].sort();
}

export function series<T>(
  items: T[],
  dateOf: (item: T) => string | null | undefined,
  range: DateRange,
  bucket: Bucket,
  valueOf: (item: T) => number = () => 1,
): Array<{ key: string; value: number }> {
  const values = new Map(emptyBuckets(range, bucket).map((k) => [k, 0]));
  for (const item of items) {
    const at = dateOf(item);
    if (!at || !inRange(at, range)) continue;
    const key = bucketKey(new Date(at.length === 10 ? `${at}T12:00:00` : at), bucket);
    values.set(key, (values.get(key) ?? 0) + valueOf(item));
  }
  return [...values].map(([key, value]) => ({ key, value }));
}

export function countBy<T, K extends string>(items: T[], keyOf: (item: T) => K): Array<{ key: K; count: number }> {
  const counts = new Map<K, number>();
  for (const item of items) counts.set(keyOf(item), (counts.get(keyOf(item)) ?? 0) + 1);
  return [...counts].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export const average = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
export const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : null);

// ── Follow-ups ──────────────────────────────────────────────────────────────
const graceMs = (scoring: Scoring) => Math.max(0, Number(scoring.graceMinutes) || 0) * 60_000;

/** Pending and past its deadline (plus the grace period). */
export const isOverdueNow = (f: FollowUp, scoring: Scoring = DEFAULT_SCORING, now = Date.now()) =>
  f.status === "pending" && new Date(f.dueAt).getTime() + graceMs(scoring) < now;

/** Missed its deadline at some point, even if it was done or moved afterwards. */
export const wentOverdue = (f: FollowUp, scoring: Scoring = DEFAULT_SCORING, now = Date.now()) =>
  !!f.wasOverdue || isOverdueNow(f, scoring, now);

export type FollowUpBucket = "overdue" | "today" | "upcoming" | "done";

export function followUpBucket(f: FollowUp, scoring: Scoring = DEFAULT_SCORING, now = new Date()): FollowUpBucket | null {
  if (f.status === "done") return "done";
  if (f.status !== "pending") return null;
  if (isOverdueNow(f, scoring, now.getTime())) return "overdue";
  return dayKey(f.dueAt) <= dayKey(now) ? "today" : "upcoming";
}

// ── Lead health ─────────────────────────────────────────────────────────────
export type LeadFlag = "unassigned" | "no_next_step" | "overdue" | "neglected" | "stale";

/** Problems that need a manager's attention. */
export function leadFlags(
  lead: Lead,
  pendingByLead: Map<string, FollowUp[]>,
  scoring: Scoring = DEFAULT_SCORING,
  now = Date.now(),
): LeadFlag[] {
  if (!isOpen(lead.status)) return [];
  const flags: LeadFlag[] = [];
  const pending = pendingByLead.get(lead.id) ?? [];
  if (!lead.assignedTo) flags.push("unassigned");
  else if (!pending.length) flags.push("no_next_step");
  if (pending.some((f) => isOverdueNow(f, scoring, now))) flags.push("overdue");
  const since = lead.assignedAt ?? lead.createdAt;
  if (lead.assignedTo && !lead.firstAttemptAt && now - new Date(since).getTime() > NEGLECT_FIRST_CONTACT_HOURS * 3_600_000) {
    flags.push("neglected");
  }
  if (now - new Date(lead.lastActivityAt).getTime() > STALE_DAYS * 86_400_000) flags.push("stale");
  return flags;
}

export function pendingIndex(followups: FollowUp[]): Map<string, FollowUp[]> {
  const map = new Map<string, FollowUp[]>();
  for (const f of followups) {
    if (f.status !== "pending") continue;
    const list = map.get(f.leadId) ?? [];
    list.push(f);
    map.set(f.leadId, list);
  }
  return map;
}

export function leadOverview(leads: Lead[], followups: FollowUp[], scoring: Scoring = DEFAULT_SCORING, now = new Date()) {
  const today = dayKey(now);
  const pending = pendingIndex(followups);
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);
  const open = leads.filter((l) => isOpen(l.status));
  const flags = new Map(open.map((l) => [l.id, leadFlags(l, pending, scoring, now.getTime())]));
  const has = (flag: LeadFlag) => open.filter((l) => flags.get(l.id)!.includes(flag)).length;
  return {
    total: leads.length,
    newToday: leads.filter((l) => dayKey(l.createdAt) === today).length,
    active: open.length,
    unassigned: has("unassigned"),
    dueToday: open.filter((l) => (pending.get(l.id) ?? []).some((f) => new Date(f.dueAt) <= endOfToday)).length,
    overdue: has("overdue"),
    noNextStep: has("no_next_step"),
    neglected: has("neglected"),
    stale: has("stale"),
  };
}

// ── Money ───────────────────────────────────────────────────────────────────
export const activeSale = (s: Sale) => s.status === "active";
export const outstandingOf = (s: Sale) => (activeSale(s) ? Math.max(0, s.amountDzd - s.paidDzd) : 0);

/** The value a lost lead represented: the estimate, else the course price. */
export function lostValue(lead: Lead, courseById: Map<string, Course>): number {
  if (lead.estimatedValueDzd) return lead.estimatedValueDzd;
  return (lead.courseId && courseById.get(lead.courseId)?.priceDzd) || 0;
}

// ── Employee performance ────────────────────────────────────────────────────
export interface PerfInput {
  staff: Staff[];
  leads: Lead[];
  followups: FollowUp[];
  interactions: Interaction[];
  sales: Sale[];
  assignments: Assignment[];
  scoring: Scoring;
}

export interface EmployeeStats {
  staffId: string;
  received: number;
  contacted: number;
  qualified: number;
  followupsDue: number;
  followupsDone: number;
  followupsOnTime: number;
  followupsLate: number;
  overdue: number;
  conversions: number;
  verifiedConversions: number;
  assists: number;
  lost: number;
  revenue: number;
  collected: number;
  commission: number;
  /** Conversions ÷ leads received in the period. */
  conversionRate: number | null;
  /** Conversion rate pulled towards the team average when there are few leads (fairer for small samples). */
  adjustedConversion: number | null;
  /** Follow-ups completed ÷ follow-ups that fell due. */
  completionRate: number | null;
  onTimeRate: number | null;
  avgResponseMinutes: number | null;
  points: number;
  pointsBreakdown: Record<"conversion" | "assist" | "qualified" | "followupOnTime" | "followupLate" | "overdue" | "verified", number>;
}

/** Weight of the team average in the adjusted conversion rate, in "virtual leads". */
const PRIOR_LEADS = 5;

export function employeeStats(input: PerfInput, range: DateRange, now = new Date()): EmployeeStats[] {
  const { scoring } = input;
  const nowMs = now.getTime();
  const sales = input.sales.filter(activeSale);

  const firstAttempt = new Map<string, number[]>(); // `${staffId}|${leadId}` -> attempt times
  for (const i of input.interactions) {
    const key = `${i.staffId}|${i.leadId}`;
    const list = firstAttempt.get(key) ?? [];
    list.push(new Date(i.at).getTime());
    firstAttempt.set(key, list);
  }

  const rows = input.staff.map((member): EmployeeStats => {
    const id = member.id;
    const received = new Set(
      input.assignments.filter((a) => a.toId === id && inRange(a.createdAt, range)).map((a) => a.leadId),
    );
    const contacted = new Set(
      input.interactions
        .filter((i) => i.staffId === id && isSuccessful(i.outcome) && inRange(i.at, range))
        .map((i) => i.leadId),
    );
    const qualified = input.leads.filter((l) => l.qualifiedBy === id && inRange(l.qualifiedAt, range)).length;

    const mineDue = input.followups.filter(
      (f) => f.assignedTo === id && inRange(f.dueAt, range) && new Date(f.dueAt).getTime() <= nowMs,
    );
    const counted = mineDue.filter((f) => f.status !== "cancelled" || wentOverdue(f, scoring, nowMs));
    const done = input.followups.filter((f) => f.status === "done" && f.completedBy === id && inRange(f.completedAt, range));
    const onTime = done.filter((f) => f.onTime === true).length;
    const overdue = input.followups.filter(
      (f) => f.assignedTo === id && inRange(f.dueAt, range) && wentOverdue(f, scoring, nowMs),
    ).length;

    const closed = sales.filter((s) => s.closerId === id && inRange(s.registrationDate, range));
    const assists = sales.filter(
      (s) => s.closerId !== id && (s.contributors ?? []).includes(id) && inRange(s.registrationDate, range),
    ).length;
    const lost = input.leads.filter((l) => l.status === "lost" && l.assignedTo === id && inRange(l.lostAt, range)).length;

    const responses: number[] = [];
    for (const a of input.assignments) {
      if (a.toId !== id || !inRange(a.createdAt, range)) continue;
      const assignedAt = new Date(a.createdAt).getTime();
      const after = (firstAttempt.get(`${id}|${a.leadId}`) ?? []).filter((t) => t >= assignedAt);
      if (after.length) responses.push((Math.min(...after) - assignedAt) / 60_000);
    }

    const verified = closed.filter((s) => s.verified).length;
    const breakdown = {
      conversion: closed.length * scoring.conversion,
      assist: assists * scoring.assist,
      qualified: qualified * scoring.qualified,
      followupOnTime: onTime * scoring.followupOnTime,
      followupLate: (done.length - onTime) * scoring.followupLate,
      overdue: -overdue * scoring.overduePenalty,
      verified: verified * scoring.verifiedBonus,
    };
    const doneOfDue = counted.filter((f) => f.status === "done").length;
    return {
      staffId: id,
      received: received.size,
      contacted: contacted.size,
      qualified,
      followupsDue: counted.length,
      followupsDone: done.length,
      followupsOnTime: onTime,
      followupsLate: done.length - onTime,
      overdue,
      conversions: closed.length,
      verifiedConversions: verified,
      assists,
      lost,
      revenue: closed.reduce((sum, s) => sum + s.amountDzd, 0),
      collected: closed.reduce((sum, s) => sum + s.paidDzd, 0),
      commission: closed.reduce((sum, s) => sum + (s.commissionDzd || 0), 0),
      conversionRate: ratio(closed.length, received.size),
      adjustedConversion: null,
      completionRate: ratio(doneOfDue, counted.length),
      onTimeRate: ratio(counted.filter((f) => f.status === "done" && f.onTime).length, counted.length),
      avgResponseMinutes: average(responses),
      points: Object.values(breakdown).reduce((a, b) => a + b, 0),
      pointsBreakdown: breakdown,
    };
  });

  const teamReceived = rows.reduce((sum, r) => sum + r.received, 0);
  const teamConversions = rows.reduce((sum, r) => sum + r.conversions, 0);
  const teamRate = teamReceived ? teamConversions / teamReceived : 0;
  for (const row of rows) {
    row.adjustedConversion =
      row.received || row.conversions ? (row.conversions + teamRate * PRIOR_LEADS) / (row.received + PRIOR_LEADS) : null;
  }
  return rows;
}

export type RankBy = "points" | "conversions" | "adjustedConversion" | "revenue" | "onTimeRate";

/** Ranked rows. Ties share a rank. Employees with nothing in the period come last, unranked. */
export function leaderboard(rows: EmployeeStats[], by: RankBy = "points") {
  const value = (r: EmployeeStats) => (r[by] ?? -Infinity) as number;
  const active = (r: EmployeeStats) => r.received + r.followupsDone + r.conversions + r.assists + r.overdue + r.qualified > 0;
  const sorted = [...rows].sort(
    (a, b) =>
      Number(active(b)) - Number(active(a)) ||
      value(b) - value(a) ||
      b.conversions - a.conversions ||
      (b.onTimeRate ?? 0) - (a.onTimeRate ?? 0),
  );
  let rank = 0;
  let previous: number | null = null;
  return sorted.map((row, index) => {
    if (!active(row)) return { ...row, rank: null as number | null };
    if (previous === null || value(row) !== previous) rank = index + 1;
    previous = value(row);
    return { ...row, rank: rank as number | null };
  });
}

// ── Targets and achievements ────────────────────────────────────────────────
export function targetProgress(member: Staff, month: EmployeeStats) {
  return {
    sales: member.targetSales > 0 ? { done: month.conversions, target: member.targetSales, ratio: month.conversions / member.targetSales } : null,
    revenue:
      member.targetRevenueDzd > 0
        ? { done: month.revenue, target: member.targetRevenueDzd, ratio: month.revenue / member.targetRevenueDzd }
        : null,
  };
}

export const ACHIEVEMENTS = ["first_sale", "five_in_month", "ten_in_month", "perfect_week", "fast_responder", "top_closer", "target_hit"] as const;
export type Achievement = (typeof ACHIEVEMENTS)[number];

export function achievementsFor(
  staffId: string,
  ctx: { allTime: EmployeeStats[]; month: EmployeeStats[]; week: EmployeeStats[]; member: Staff },
): Achievement[] {
  const all = ctx.allTime.find((r) => r.staffId === staffId);
  const month = ctx.month.find((r) => r.staffId === staffId);
  const week = ctx.week.find((r) => r.staffId === staffId);
  const out: Achievement[] = [];
  if (all && all.conversions >= 1) out.push("first_sale");
  if (month && month.conversions >= 5) out.push("five_in_month");
  if (month && month.conversions >= 10) out.push("ten_in_month");
  if (week && week.followupsDue >= 5 && week.overdue === 0 && week.onTimeRate === 1) out.push("perfect_week");
  if (month && month.received >= 5 && month.avgResponseMinutes !== null && month.avgResponseMinutes <= 15) out.push("fast_responder");
  const best = Math.max(0, ...ctx.month.map((r) => r.conversions));
  if (month && best > 0 && month.conversions === best) out.push("top_closer");
  if (month) {
    const t = targetProgress(ctx.member, month);
    if ((t.sales && t.sales.ratio >= 1) || (t.revenue && t.revenue.ratio >= 1)) out.push("target_hit");
  }
  return out;
}

/** Month by month history for one employee (oldest first). */
export function monthlyHistory(input: PerfInput, staffId: string, months: number, now = new Date()) {
  const out: Array<{ month: string } & EmployeeStats> = [];
  const member = input.staff.find((s) => s.id === staffId);
  if (!member) return out;
  for (let i = months - 1; i >= 0; i--) {
    const start = new Date(now.getFullYear(), now.getMonth() - i, 1, 12);
    const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 0, 12);
    const range = { from: dayKey(start), to: dayKey(end < now ? end : now) };
    const [row] = employeeStats({ ...input, staff: [member] }, range, now);
    out.push({ month: dayKey(start).slice(0, 7), ...row });
  }
  return out;
}

// ── Management analytics ────────────────────────────────────────────────────
export interface AnalyticsInput {
  leads: Lead[];
  followups: FollowUp[];
  sales: Sale[];
  courses: Course[];
  staff: Staff[];
  scoring: Scoring;
}

/** How far each lead went: a lead that registered also counts as contacted and qualified. */
export function funnel(leads: Lead[]) {
  const contacted = leads.filter((l) => l.firstAttemptAt || (l.status !== "new" && l.status !== "lost") || l.convertedAt);
  const qualified = leads.filter((l) => l.qualifiedAt);
  const pending = leads.filter((l) => l.status === "registration_pending" || l.status === "converted");
  const converted = leads.filter((l) => l.status === "converted");
  return [
    { key: "leads", count: leads.length },
    { key: "contacted", count: contacted.length },
    { key: "interested", count: qualified.length },
    { key: "registration_pending", count: pending.length },
    { key: "converted", count: converted.length },
  ];
}

export function salesSummary(sales: Sale[], range: DateRange) {
  const inPeriod = sales.filter((s) => activeSale(s) && inRange(s.registrationDate, range));
  return {
    registrations: inPeriod.length,
    revenue: inPeriod.reduce((sum, s) => sum + s.amountDzd, 0),
    collected: inPeriod.reduce((sum, s) => sum + s.paidDzd, 0),
    /** Not range-bound: everything still owed on active registrations. */
    outstanding: sales.reduce((sum, s) => sum + outstandingOf(s), 0),
    unverified: inPeriod.filter((s) => !s.verified).length,
  };
}

export function periodKpis(data: AnalyticsInput, range: DateRange) {
  const leads = data.leads.filter((l) => inRange(l.createdAt, range));
  const converted = leads.filter((l) => l.status === "converted").length;
  const lost = data.leads.filter((l) => l.status === "lost" && inRange(l.lostAt, range)).length;
  const sales = salesSummary(data.sales, range);
  return {
    leads: leads.length,
    converted,
    conversionRate: ratio(converted, leads.length),
    lost,
    ...sales,
  };
}

export function bySource(data: AnalyticsInput, range: DateRange) {
  const leads = data.leads.filter((l) => inRange(l.createdAt, range));
  const saleByLead = new Map<string, number>();
  for (const s of data.sales) if (activeSale(s)) saleByLead.set(s.leadId, (saleByLead.get(s.leadId) ?? 0) + s.amountDzd);
  return LEAD_SOURCES.map((source) => {
    const mine = leads.filter((l) => l.source === source);
    const converted = mine.filter((l) => l.status === "converted");
    return {
      source,
      leads: mine.length,
      converted: converted.length,
      lost: mine.filter((l) => l.status === "lost").length,
      conversionRate: ratio(converted.length, mine.length),
      revenue: converted.reduce((sum, l) => sum + (saleByLead.get(l.id) ?? 0), 0),
    };
  })
    .filter((row) => row.leads > 0)
    .sort((a, b) => b.leads - a.leads);
}

export function byCampaign(data: AnalyticsInput, range: DateRange) {
  const leads = data.leads.filter((l) => inRange(l.createdAt, range) && (l.campaign || l.adTitle));
  const groups = new Map<string, Lead[]>();
  for (const l of leads) {
    const key = (l.campaign || l.adTitle)!.trim();
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  return [...groups]
    .map(([campaign, list]) => {
      const converted = list.filter((l) => l.status === "converted").length;
      return { campaign, source: list[0].source as LeadSource, leads: list.length, converted, conversionRate: ratio(converted, list.length) };
    })
    .sort((a, b) => b.converted - a.converted || b.leads - a.leads);
}

export function byCourse(data: AnalyticsInput, range: DateRange) {
  const leads = data.leads.filter((l) => inRange(l.createdAt, range));
  const sales = data.sales.filter((s) => activeSale(s) && inRange(s.registrationDate, range));
  return data.courses
    .map((course) => {
      const mine = sales.filter((s) => s.courseId === course.id);
      return {
        course,
        leads: leads.filter((l) => l.courseId === course.id).length,
        registrations: mine.length,
        revenue: mine.reduce((sum, s) => sum + s.amountDzd, 0),
        outstanding: data.sales.filter((s) => s.courseId === course.id).reduce((sum, s) => sum + outstandingOf(s), 0),
      };
    })
    .filter((row) => row.leads || row.registrations || row.course.status === "active")
    .sort((a, b) => b.registrations - a.registrations || b.leads - a.leads);
}

/** Lost leads in the period (by the date they were lost). */
export function lostAnalysis(data: AnalyticsInput, range: DateRange, bucket: Bucket) {
  const courseById = new Map(data.courses.map((c) => [c.id, c]));
  const lost = data.leads.filter((l) => l.status === "lost" && inRange(l.lostAt, range));
  const convertedInPeriod = data.leads.filter((l) => l.status === "converted" && inRange(l.convertedAt, range)).length;
  const valueOf = (l: Lead) => lostValue(l, courseById);
  const group = <K extends string>(keyOf: (l: Lead) => K) => {
    const map = new Map<K, { count: number; value: number }>();
    for (const l of lost) {
      const row = map.get(keyOf(l)) ?? { count: 0, value: 0 };
      row.count += 1;
      row.value += valueOf(l);
      map.set(keyOf(l), row);
    }
    return [...map].map(([key, row]) => ({ key, ...row })).sort((a, b) => b.count - a.count);
  };
  return {
    total: lost.length,
    estimatedValue: lost.reduce((sum, l) => sum + valueOf(l), 0),
    /** Lost ÷ (lost + converted) among leads that were decided in the period. */
    lossRate: ratio(lost.length, lost.length + convertedInPeriod),
    convertedInPeriod,
    recovered: data.leads.filter((l) => l.reactivatedCount > 0 && l.status === "converted" && inRange(l.convertedAt, range)).length,
    byReason: group((l) => (l.lostReason ?? "other") as LostReason),
    byEmployee: group((l) => l.assignedTo ?? "unassigned"),
    byCourse: group((l) => l.courseId ?? "none"),
    bySource: group((l) => l.source),
    trend: series(lost, (l) => l.lostAt, range, bucket),
    trendByReason: LOST_REASONS.map((reason) => ({
      reason,
      points: series(lost.filter((l) => (l.lostReason ?? "other") === reason), (l) => l.lostAt, range, bucket),
    })).filter((row) => row.points.some((p) => p.value > 0)),
    leads: lost,
  };
}

/** Open problems per employee: what the management dashboard shows first. */
export function neglectByEmployee(data: AnalyticsInput, now = new Date()) {
  const pending = pendingIndex(data.followups);
  return data.staff
    .map((member) => {
      const mine = data.leads.filter((l) => l.assignedTo === member.id && isOpen(l.status));
      const flags = mine.map((l) => leadFlags(l, pending, data.scoring, now.getTime()));
      const overdueFollowUps = data.followups.filter((f) => f.assignedTo === member.id && isOverdueNow(f, data.scoring, now.getTime()));
      return {
        staff: member,
        open: mine.length,
        overdueFollowUps: overdueFollowUps.length,
        oldestOverdue: overdueFollowUps.map((f) => f.dueAt).sort()[0] ?? null,
        noNextStep: flags.filter((f) => f.includes("no_next_step")).length,
        neglected: flags.filter((f) => f.includes("neglected")).length,
        stale: flags.filter((f) => f.includes("stale")).length,
      };
    })
    .filter((row) => row.open > 0 || row.overdueFollowUps > 0)
    .sort((a, b) => b.overdueFollowUps + b.neglected + b.noNextStep - (a.overdueFollowUps + a.neglected + a.noNextStep));
}
