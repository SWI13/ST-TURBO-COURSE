import { z } from "zod";
import { can } from "~/lib/permissions";
import {
  achievementsFor,
  employeeStats,
  leaderboard,
  monthlyHistory,
  rangeForPeriod,
  targetProgress,
  type EmployeeStats,
  type PerfInput,
  type Period,
  type RankBy,
} from "~/lib/stats";
import type { Assignment, FollowUp, Interaction, Lead, Sale, SessionUser, Staff } from "~/lib/types";
import { db } from "../db.server";
import { forbidden, notFound } from "../errors";
import { getSettings } from "../session.server";
import { rpc, zDay, zId } from "./core";

/** People who appear in rankings: everyone who works on leads, plus anyone credited with results. */
const ranked = (staff: Staff[]) => staff.filter((s) => s.role !== "accountant");

async function loadPerfInput(): Promise<PerfInput> {
  const [staff, leads, followups, interactions, sales, assignments, settings] = await Promise.all([
    db.list<Staff>("staff"),
    db.list<Lead>("leads"),
    db.list<FollowUp>("followups"),
    db.list<Interaction>("interactions"),
    db.list<Sale>("sales"),
    db.list<Assignment>("assignments"),
    getSettings(),
  ]);
  return { staff: ranked(staff), leads, followups, interactions, sales, assignments, scoring: settings.scoring };
}

const MONEY_FIELDS = ["revenue", "collected", "commission"] as const;

/** Employees see team rankings; revenue and commission stay private unless finance is theirs to see. */
function redact<T extends EmployeeStats>(user: SessionUser, row: T): T {
  if (can(user, "finance.view") || row.staffId === user.id) return row;
  const copy = { ...row };
  for (const key of MONEY_FIELDS) (copy as Record<string, unknown>)[key] = null;
  return copy;
}

const zPeriod = z.enum(["day", "week", "month", "all"]);

export const performanceProcedures = {
  "performance.board": rpc({
    input: z.object({
      period: zPeriod.default("month"),
      by: z.enum(["points", "conversions", "adjustedConversion", "revenue", "onTimeRate"]).default("points"),
      /** Optional custom range (managers' reports). */
      from: zDay.optional(),
      to: zDay.optional(),
    }),
    async run({ user }, input) {
      const by: RankBy = input.by === "revenue" && !can(user, "finance.view") ? "points" : input.by;
      const data = await loadPerfInput();
      const now = new Date();
      const range = input.from && input.to ? { from: input.from, to: input.to } : rangeForPeriod(input.period as Period, now);
      const rows = employeeStats(data, range, now);
      const month = input.period === "month" && !input.from ? rows : employeeStats(data, rangeForPeriod("month", now), now);
      const week = employeeStats(data, rangeForPeriod("week", now), now);
      const allTime = employeeStats(data, rangeForPeriod("all", now), now);
      const staffById = new Map(data.staff.map((s) => [s.id, s]));
      const board = leaderboard(rows, by)
        .filter((row) => staffById.get(row.staffId)?.isActive || row.rank !== null)
        .map((row) => {
          const member = staffById.get(row.staffId)!;
          const monthRow = month.find((m) => m.staffId === row.staffId)!;
          const showTargets = can(user, "team.view") || row.staffId === user.id;
          return {
            ...redact(user, row),
            achievements: achievementsFor(row.staffId, { allTime, month, week, member }),
            target: showTargets ? targetProgress(member, monthRow) : null,
          };
        });
      if (!can(user, "finance.view")) {
        for (const row of board) {
          if (row.target && row.staffId !== user.id) row.target = { ...row.target, revenue: null };
        }
      }
      return { range, by, rows: board, scoring: data.scoring };
    },
  }),

  "performance.employee": rpc({
    input: z.object({ staffId: zId, months: z.number().int().min(1).max(24).default(6) }),
    async run({ user }, { staffId, months }) {
      if (staffId !== user.id && !can(user, "team.view")) throw forbidden("You can only open your own history");
      const data = await loadPerfInput();
      const member = data.staff.find((s) => s.id === staffId);
      if (!member) throw notFound("Employee");
      const now = new Date();
      const history = monthlyHistory(data, staffId, months, now).map((row) => redact(user, row));
      const periods = Object.fromEntries(
        (["day", "week", "month", "all"] as Period[]).map((p) => {
          const rows = employeeStats(data, rangeForPeriod(p, now), now);
          const ranked = leaderboard(rows, "points");
          const mine = ranked.find((r) => r.staffId === staffId)!;
          return [p, { ...redact(user, mine), outOf: ranked.filter((r) => r.rank !== null).length }];
        }),
      );
      return { staffId, history, periods };
    },
  }),
};
