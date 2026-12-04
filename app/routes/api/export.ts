import type { LoaderFunctionArgs } from "react-router";
import { dayKey } from "~/lib/format";
import { can, canAccessLead } from "~/lib/permissions";
import { employeeStats, inRange, leaderboard, outstandingOf, wentOverdue, type DateRange } from "~/lib/stats";
import type { Assignment, Course, FollowUp, Interaction, Lead, Payment, Sale, SessionUser, Staff } from "~/lib/types";
import { db } from "~/server/db.server";
import { forbidden, HttpError, jsonError } from "~/server/errors";
import { canSeeSale } from "~/server/rpc/sales";
import { getSettings, requireUser } from "~/server/session.server";

/**
 * GET /api/export/:report?from=yyyy-mm-dd&to=yyyy-mm-dd — CSV for Excel.
 * The same permission rules as the screens: nobody exports what they cannot see.
 */

type Cell = string | number | boolean | null | undefined;

function csv(header: string[], rows: Cell[][]): string {
  const escape = (value: Cell) => {
    if (value === null || value === undefined) return "";
    const text = String(value);
    // Neutralise spreadsheet formulas typed into free-text fields.
    const safe = /^[=+\-@\t\r]/.test(text) && Number.isNaN(Number(text)) ? `'${text}` : text;
    return /[",;\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  // BOM so Excel opens Arabic text correctly.
  return "﻿" + [header, ...rows].map((row) => row.map(escape).join(",")).join("\r\n");
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function loader({ request, params }: LoaderFunctionArgs) {
  try {
    const user = await requireUser(request);
    const url = new URL(request.url);
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const range: DateRange = {
      from: from && DAY_RE.test(from) ? from : "2000-01-01",
      to: to && DAY_RE.test(to) ? to : "2999-12-31",
    };
    const body = await build(params.report ?? "", user, range);
    const name = `sm-academy-${params.report}-${dayKey(new Date())}.csv`;
    return new Response(body, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}

async function build(report: string, user: SessionUser, range: DateRange): Promise<string> {
  const [staff, courses] = await Promise.all([db.list<Staff>("staff"), db.list<Course>("courses")]);
  const staffName = (id: string | null | undefined) => (id ? (staff.find((s) => s.id === id)?.name ?? "—") : "");
  const courseName = (id: string | null | undefined) => (id ? (courses.find((c) => c.id === id)?.name ?? "—") : "");
  const finance = can(user, "finance.view");

  switch (report) {
    case "leads": {
      if (!can(user, "leads.view")) throw forbidden();
      const leads = (await db.list<Lead>("leads")).filter((l) => canAccessLead(user, l.assignedTo) && inRange(l.createdAt, range));
      return csv(
        ["Name", "Phone", "Email", "Course", "Source", "Campaign", "Status", "Priority", "Owner", "Original owner", "Received", "First attempt", "Last contact", "Next follow-up", "Estimated value (DZD)", "Lost reason", "Lost note", "Contributors"],
        leads.map((l) => [
          l.displayName ?? l.waName, l.phone, l.email, courseName(l.courseId), l.source, l.campaign, l.status, l.priority,
          staffName(l.assignedTo), staffName(l.originalOwnerId), l.createdAt, l.firstAttemptAt, l.lastContactAt, l.nextFollowUpAt,
          l.estimatedValueDzd, l.lostReason, l.lostNote, (l.contributors ?? []).map(staffName).join(" / "),
        ]),
      );
    }
    case "followups": {
      if (!can(user, "leads.view")) throw forbidden();
      const settings = await getSettings();
      const leads = new Map((await db.list<Lead>("leads")).map((l) => [l.id, l]));
      const rows = (await db.list<FollowUp>("followups")).filter(
        (f) => inRange(f.dueAt, range) && (can(user, "leads.view_all") || f.assignedTo === user.id),
      );
      return csv(
        ["Lead", "Phone", "Assigned to", "Due", "Channel", "Status", "Completed", "Completed by", "Outcome", "On time", "Missed deadline", "Note"],
        rows.map((f) => {
          const lead = leads.get(f.leadId);
          return [lead?.displayName ?? lead?.waName, lead?.phone, staffName(f.assignedTo), f.dueAt, f.channel, f.status, f.completedAt,
            staffName(f.completedBy), f.outcome, f.onTime, wentOverdue(f, settings.scoring), f.note];
        }),
      );
    }
    case "sales": {
      const sales = (await db.list<Sale>("sales")).filter((s) => canSeeSale(user, s) && inRange(s.registrationDate, range));
      return csv(
        ["Student", "Phone", "Course", "Registration date", "Session", "Status", "Amount (DZD)", "Paid (DZD)", "Outstanding (DZD)", "Payment status", "Closer", "Original owner", "Owner at closing", "Contributors", "Verified", "Verified by", "Commission (DZD)", "Cancel reason"],
        sales.map((s) => {
          const money = finance || s.closerId === user.id;
          return [s.studentName, s.phone, courseName(s.courseId), s.registrationDate, s.sessionLabel, s.status,
            money ? s.amountDzd : null, money ? s.paidDzd : null, money ? outstandingOf(s) : null, s.paymentStatus,
            staffName(s.closerId), staffName(s.originalOwnerId), staffName(s.ownerAtClose), (s.contributors ?? []).map(staffName).join(" / "),
            s.verified, staffName(s.verifiedBy), finance || s.closerId === user.id ? s.commissionDzd : null, s.cancelReason];
        }),
      );
    }
    case "payments": {
      if (!can(user, "finance.view") && !can(user, "payments.manage")) throw forbidden();
      const sales = new Map((await db.list<Sale>("sales")).map((s) => [s.id, s]));
      const payments = (await db.list<Payment>("payments")).filter((p) => inRange(p.paidOn, range));
      return csv(
        ["Date", "Student", "Course", "Kind", "Amount (DZD)", "Method", "Recorded by", "Note"],
        payments.map((p) => {
          const sale = sales.get(p.saleId);
          return [p.paidOn, sale?.studentName, courseName(sale?.courseId), p.kind, p.amountDzd, p.method, staffName(p.recordedBy), p.note];
        }),
      );
    }
    case "lost": {
      if (!can(user, "reports.view")) throw forbidden();
      const leads = (await db.list<Lead>("leads")).filter((l) => l.status === "lost" && inRange(l.lostAt, range));
      return csv(
        ["Name", "Phone", "Course", "Source", "Campaign", "Owner", "Lost on", "Reason", "Note", "Estimated value (DZD)", "Times reactivated"],
        leads.map((l) => {
          const value = l.estimatedValueDzd ?? courses.find((c) => c.id === l.courseId)?.priceDzd ?? null;
          return [l.displayName ?? l.waName, l.phone, courseName(l.courseId), l.source, l.campaign, staffName(l.assignedTo), l.lostAt,
            l.lostReason, l.lostNote, value, l.reactivatedCount];
        }),
      );
    }
    case "performance": {
      const settings = await getSettings();
      const [leads, followups, interactions, sales, assignments] = await Promise.all([
        db.list<Lead>("leads"), db.list<FollowUp>("followups"), db.list<Interaction>("interactions"), db.list<Sale>("sales"), db.list<Assignment>("assignments"),
      ]);
      const ranked = staff.filter((s) => s.role !== "accountant" && (can(user, "team.view") || s.id === user.id));
      const rows = leaderboard(
        employeeStats({ staff: staff.filter((s) => s.role !== "accountant"), leads, followups, interactions, sales, assignments, scoring: settings.scoring }, range),
      ).filter((r) => ranked.some((s) => s.id === r.staffId));
      return csv(
        ["Rank", "Employee", "Points", "Leads received", "Contacted", "Qualified", "Follow-ups due", "Follow-ups done", "On time", "Overdue", "Completion rate", "Registrations", "Verified", "Assists", "Lost", "Conversion rate", "Adjusted conversion", "Avg response (min)", "Revenue (DZD)"],
        rows.map((r) => [
          r.rank, staffName(r.staffId), r.points, r.received, r.contacted, r.qualified, r.followupsDue, r.followupsDone, r.followupsOnTime,
          r.overdue, pct(r.completionRate), r.conversions, r.verifiedConversions, r.assists, r.lost, pct(r.conversionRate),
          pct(r.adjustedConversion), r.avgResponseMinutes === null ? null : Math.round(r.avgResponseMinutes),
          finance || r.staffId === user.id ? r.revenue : null,
        ]),
      );
    }
    default:
      throw new HttpError(404, "not_found", "Unknown report");
  }
}

const pct = (value: number | null) => (value === null ? null : `${Math.round(value * 100)}%`);
