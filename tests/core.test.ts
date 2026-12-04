import { describe, expect, it } from "vitest";
import { DEFAULT_SCORING } from "~/lib/constants";
import { formatDzd, initials, leadName, slugify } from "~/lib/format";
import { can, canAccessLead, capabilitiesOf } from "~/lib/permissions";
import { formatPhone, maskPhone, normalizeDzPhone, waChatLink, waIdToE164 } from "~/lib/phone";
import {
  achievementsFor,
  employeeStats,
  followUpBucket,
  funnel,
  isOverdueNow,
  leaderboard,
  leadFlags,
  leadOverview,
  lostAnalysis,
  median,
  pendingIndex,
  previousRange,
  salesSummary,
  series,
  targetProgress,
  wentOverdue,
  type PerfInput,
} from "~/lib/stats";
import type { Assignment, Course, FollowUp, Interaction, Lead, Sale, Staff } from "~/lib/types";

// ── Fixtures ────────────────────────────────────────────────────────────────
const NOW = new Date("2026-12-04T12:00:00");
const iso = (s: string) => new Date(s).toISOString();
const base = (id: string, at = "2026-12-01T09:00:00") => ({ id, createdAt: iso(at), updatedAt: iso(at) });

const staff = (id: string, role: Staff["role"] = "sales", extra: Partial<Staff> = {}): Staff =>
  ({ ...base(id), name: id, email: `${id}@x.dz`, role, isActive: true, inRotation: role === "sales", extraCaps: [], targetSales: 0, targetRevenueDzd: 0, lastLoginAt: null, ...extra }) as Staff;

const lead = (id: string, extra: Partial<Lead> = {}): Lead =>
  ({
    ...base(id),
    phone: `+2135550000${id.length}`,
    displayName: id,
    status: "new",
    priority: "normal",
    source: "website",
    courseId: "c1",
    assignedTo: "amel",
    originalOwnerId: "amel",
    assignedAt: iso("2026-12-01T09:00:00"),
    contributors: [],
    firstAttemptAt: null,
    lastActivityAt: iso("2026-12-04T08:00:00"),
    estimatedValueDzd: null,
    reactivatedCount: 0,
    lostReason: null,
    lostAt: null,
    convertedAt: null,
    qualifiedAt: null,
    qualifiedBy: null,
    unreadCount: 0,
    tags: [],
    profile: {},
    isDemo: false,
    ...extra,
  }) as unknown as Lead;

const followUp = (id: string, extra: Partial<FollowUp> = {}): FollowUp =>
  ({
    ...base(id),
    leadId: "l1",
    assignedTo: "amel",
    dueAt: iso("2026-12-04T10:00:00"),
    channel: "call",
    note: null,
    status: "pending",
    completedAt: null,
    completedBy: null,
    outcome: null,
    onTime: null,
    wasOverdue: false,
    createdBy: "amel",
    isDemo: false,
    ...extra,
  }) as FollowUp;

const sale = (id: string, extra: Partial<Sale> = {}): Sale =>
  ({
    ...base(id),
    leadId: "l1",
    courseId: "c1",
    studentName: "S",
    phone: null,
    registrationDate: "2026-12-02",
    sessionLabel: null,
    amountDzd: 65000,
    paidDzd: 20000,
    paymentStatus: "partial",
    status: "active",
    originalOwnerId: "amel",
    ownerAtClose: "amel",
    contributors: ["amel"],
    closerId: "amel",
    commissionDzd: 0,
    verified: false,
    verifiedBy: null,
    verifiedAt: null,
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    createdBy: "amel",
    notes: null,
    isDemo: false,
    ...extra,
  }) as Sale;

const assignment = (id: string, leadId: string, toId: string, at = "2026-12-02T09:00:00", fromId: string | null = null): Assignment =>
  ({ ...base(id, at), leadId, fromId, toId, byId: null, kind: fromId ? "transfer" : "auto", reason: null, isDemo: false }) as Assignment;

const interaction = (id: string, leadId: string, staffId: string, at: string, outcome: Interaction["outcome"] = "reached"): Interaction =>
  ({ ...base(id, at), leadId, staffId, channel: "call", outcome, note: null, followupId: null, at: iso(at), isDemo: false }) as Interaction;

const course: Course = { ...base("c1"), name: "Turbo", nameAr: null, slug: "turbo", refCode: "TRB-01", priceDzd: 65000, durationDays: 30, description: null, status: "active", isDemo: false };

const perf = (extra: Partial<PerfInput> = {}): PerfInput => ({
  staff: [staff("amel"), staff("yacine")],
  leads: [],
  followups: [],
  interactions: [],
  sales: [],
  assignments: [],
  scoring: DEFAULT_SCORING,
  ...extra,
});
const DECEMBER = { from: "2026-12-01", to: "2026-12-31" };
const row = (rows: ReturnType<typeof employeeStats>, id: string) => rows.find((r) => r.staffId === id)!;

// ── Phones and formatting (kept from the original project) ─────────────────
describe("phone numbers", () => {
  it("normalises Algerian formats to E.164", () => {
    for (const input of ["0661 23 45 67", "0661-234-567", "+213661234567", "00213661234567", "213661234567", "+213 (0) 661 23 45 67"]) {
      expect(normalizeDzPhone(input), input).toBe("+213661234567");
    }
    expect(normalizeDzPhone("033 27 19 65")).toBe("+21333271965"); // landline
  });
  it("accepts foreign numbers only in international format", () => {
    expect(normalizeDzPhone("+33 6 12 34 56 78")).toBe("+33612345678");
    expect(normalizeDzPhone("0033612345678")).toBe("+33612345678");
  });
  it("rejects invalid numbers", () => {
    for (const input of ["", "abc", "0661", "1234567890", "0861234567", "+2136612345"]) {
      expect(normalizeDzPhone(input), input).toBeNull();
    }
  });
  it("treats different spellings of one number as the same prospect (duplicate key)", () => {
    expect(normalizeDzPhone("0563 53 10 42")).toBe(normalizeDzPhone("+213 563 531 042"));
  });
  it("converts WhatsApp ids, formats, masks and builds chat links", () => {
    expect(waIdToE164("213661234567")).toBe("+213661234567");
    expect(waIdToE164("")).toBeNull();
    expect(formatPhone("+213661234567")).toBe("+213 661 23 45 67");
    expect(maskPhone("+213661234567")).toBe("+21366•••••67");
    expect(waChatLink("+213661234567")).toBe("https://wa.me/213661234567");
    expect(waChatLink(null)).toBeNull();
  });
});

describe("formatting", () => {
  it("formats DZD per language with western digits", () => {
    // Intl uses a narrow no-break space as the thousands separator.
    expect(formatDzd(285000, "fr")).toMatch(/^285\s000\sDA$/u);
    expect(formatDzd(285000, "ar")).toMatch(/^285\s000\sدج$/u);
    expect(formatDzd(285000, "en")).toMatch(/^DZD\s285,000$/u);
    expect(formatDzd(null, "fr")).toBe("—");
  });
  it("prefers the given name, then WhatsApp name, then username, then phone", () => {
    expect(leadName({ displayName: "Yacine B.", waName: "yb", phone: "+213661234567" })).toBe("Yacine B.");
    expect(leadName({ displayName: null, waName: "yb", phone: "+213661234567" })).toBe("yb");
    expect(leadName({ waUsername: "yb.dz" })).toBe("@yb.dz");
    expect(leadName({ phone: "+213661234567" })).toContain("+213661234567");
    expect(leadName({})).toBe("—");
  });
  it("builds initials and slugs", () => {
    expect(initials("Sara (démo)")).toBe("S");
    expect(initials("karim benali")).toBe("KB");
    expect(slugify("Formation Turbo Électricité !")).toBe("formation-turbo-electricite");
  });
});

// ── Permissions ─────────────────────────────────────────────────────────────
describe("role permissions", () => {
  it("gives the owner everything", () => {
    expect(capabilitiesOf({ role: "owner" })).toContain("settings.manage");
    expect(can({ role: "owner" }, "leads.delete")).toBe(true);
    expect(can({ role: "owner" }, "scoring.manage")).toBe(true);
  });
  it("lets managers run the team's leads and verify sales, but not administer", () => {
    const m = { role: "manager" as const };
    for (const cap of ["leads.view_all", "leads.assign", "leads.reactivate", "sales.verify", "finance.view", "reports.view"] as const) expect(can(m, cap), cap).toBe(true);
    for (const cap of ["leads.delete", "settings.manage", "scoring.manage", "team.manage"] as const) expect(can(m, cap), cap).toBe(false);
  });
  it("limits sales employees to their own leads and keeps finance private", () => {
    const s = { role: "sales" as const };
    expect(can(s, "leads.view")).toBe(true);
    expect(can(s, "leads.create")).toBe(true);
    for (const cap of ["leads.view_all", "leads.assign", "sales.verify", "finance.view", "reports.view"] as const) expect(can(s, cap), cap).toBe(false);
  });
  it("gives accountants payments but no leads", () => {
    const a = { role: "accountant" as const };
    expect(can(a, "payments.manage")).toBe(true);
    expect(can(a, "finance.view")).toBe(true);
    expect(can(a, "leads.view")).toBe(false);
  });
  it("adds grantable permissions per employee, never non-grantable ones", () => {
    expect(can({ role: "sales", extraCaps: ["leads.view_all"] }, "leads.view_all")).toBe(true);
    expect(can({ role: "sales", extraCaps: ["settings.manage"] }, "settings.manage")).toBe(false);
  });
  it("checks lead ownership at record level", () => {
    const amel = { id: "amel", role: "sales" as const };
    expect(canAccessLead(amel, "amel")).toBe(true);
    expect(canAccessLead(amel, "yacine")).toBe(false);
    expect(canAccessLead(amel, null)).toBe(false);
    expect(canAccessLead({ id: "n", role: "manager" }, "yacine")).toBe(true);
    expect(canAccessLead({ id: "l", role: "accountant" }, "l")).toBe(false);
    expect(can(null, "leads.view")).toBe(false);
  });
});

// ── Follow-ups and lead health ──────────────────────────────────────────────
describe("follow-up timing", () => {
  const scoring = { ...DEFAULT_SCORING, graceMinutes: 60 };
  it("is overdue only after the grace period", () => {
    expect(isOverdueNow(followUp("f", { dueAt: iso("2026-12-04T11:30:00") }), scoring, NOW.getTime())).toBe(false);
    expect(isOverdueNow(followUp("f", { dueAt: iso("2026-12-04T10:30:00") }), scoring, NOW.getTime())).toBe(true);
    expect(isOverdueNow(followUp("f", { dueAt: iso("2026-12-04T09:00:00"), status: "done" }), scoring, NOW.getTime())).toBe(false);
  });
  it("never forgets a miss once rescheduled or cancelled", () => {
    const moved = followUp("f", { dueAt: iso("2026-12-06T10:00:00"), wasOverdue: true });
    expect(isOverdueNow(moved, scoring, NOW.getTime())).toBe(false);
    expect(wentOverdue(moved, scoring, NOW.getTime())).toBe(true);
  });
  it("sorts follow-ups into the four tabs", () => {
    expect(followUpBucket(followUp("a", { dueAt: iso("2026-12-03T09:00:00") }), scoring, NOW)).toBe("overdue");
    expect(followUpBucket(followUp("b", { dueAt: iso("2026-12-04T18:00:00") }), scoring, NOW)).toBe("today");
    expect(followUpBucket(followUp("c", { dueAt: iso("2026-12-05T09:00:00") }), scoring, NOW)).toBe("upcoming");
    expect(followUpBucket(followUp("d", { status: "done" }), scoring, NOW)).toBe("done");
    expect(followUpBucket(followUp("e", { status: "cancelled" }), scoring, NOW)).toBeNull();
  });
});

describe("lead health", () => {
  const flags = (l: Lead, f: FollowUp[] = []) => leadFlags(l, pendingIndex(f), DEFAULT_SCORING, NOW.getTime());
  it("flags leads without owner or without next step", () => {
    expect(flags(lead("l1", { assignedTo: null }))).toContain("unassigned");
    expect(flags(lead("l1", { firstAttemptAt: iso("2026-12-01T10:00:00") }))).toContain("no_next_step");
    expect(flags(lead("l1", { firstAttemptAt: iso("2026-12-01T10:00:00") }), [followUp("f", { dueAt: iso("2026-12-05T10:00:00") })])).toEqual([]);
  });
  it("flags new leads not contacted within 24 h as neglected", () => {
    expect(flags(lead("l1"), [followUp("f", { dueAt: iso("2026-12-05T10:00:00") })])).toContain("neglected");
    expect(flags(lead("l1", { assignedAt: iso("2026-12-04T08:00:00") }), [followUp("f", { dueAt: iso("2026-12-05T10:00:00") })])).not.toContain("neglected");
  });
  it("ignores closed leads", () => {
    expect(flags(lead("l1", { status: "converted", assignedTo: null }))).toEqual([]);
    expect(flags(lead("l1", { status: "lost" }))).toEqual([]);
  });
  it("summarises the pipeline for the dashboard", () => {
    const leads = [
      lead("l1", { assignedTo: null, createdAt: iso("2026-12-04T09:00:00") }),
      lead("l2", { firstAttemptAt: iso("2026-12-01T10:00:00") }),
      lead("l3", { status: "converted" }),
    ];
    const o = leadOverview(leads, [followUp("f", { leadId: "l2", dueAt: iso("2026-12-03T10:00:00") })], DEFAULT_SCORING, NOW);
    expect(o).toMatchObject({ total: 3, newToday: 1, active: 2, unassigned: 1, overdue: 1, dueToday: 1 });
  });
});

// ── Performance and fairness ────────────────────────────────────────────────
describe("employee performance", () => {
  it("scores only recorded actions with the configured points", () => {
    const rows = employeeStats(
      perf({
        leads: [lead("l1", { qualifiedBy: "amel", qualifiedAt: iso("2026-12-02T10:00:00") })],
        sales: [sale("s1", { verified: true, contributors: ["amel", "yacine"] })],
        followups: [
          followUp("f1", { dueAt: iso("2026-12-02T10:00:00"), status: "done", completedBy: "amel", completedAt: iso("2026-12-02T10:10:00"), onTime: true }),
          followUp("f2", { dueAt: iso("2026-12-03T10:00:00"), status: "done", completedBy: "amel", completedAt: iso("2026-12-03T15:00:00"), onTime: false, wasOverdue: true }),
        ],
      }),
      DECEMBER,
      NOW,
    );
    const amel = row(rows, "amel");
    const s = DEFAULT_SCORING;
    expect(amel.conversions).toBe(1);
    expect(amel.pointsBreakdown).toEqual({
      conversion: s.conversion,
      assist: 0,
      qualified: s.qualified,
      followupOnTime: s.followupOnTime,
      followupLate: s.followupLate,
      overdue: -s.overduePenalty,
      verified: s.verifiedBonus,
    });
    // The colleague who worked on the lead is credited with an assist, not the sale.
    expect(row(rows, "yacine")).toMatchObject({ conversions: 0, assists: 1, points: s.assist });
  });

  it("keeps an overdue follow-up counted against the employee who missed it after a transfer", () => {
    // Amel missed it, the lead moved to Yacine: the missed copy stays Amel's, Yacine gets a fresh one.
    const rows = employeeStats(
      perf({
        followups: [
          followUp("old", { assignedTo: "amel", dueAt: iso("2026-12-02T10:00:00"), status: "cancelled", wasOverdue: true }),
          followUp("new", { assignedTo: "yacine", dueAt: iso("2026-12-04T13:00:00") }),
        ],
      }),
      DECEMBER,
      NOW,
    );
    expect(row(rows, "amel").overdue).toBe(1);
    expect(row(rows, "yacine").overdue).toBe(0);
  });

  it("does not let one lucky lead top the conversion ranking", () => {
    const assignments = [
      assignment("a1", "x1", "amel"),
      ...Array.from({ length: 20 }, (_, i) => assignment(`b${i}`, `y${i}`, "yacine")),
      ...Array.from({ length: 20 }, (_, i) => assignment(`c${i}`, `z${i}`, "rania")),
    ];
    const sales = [
      sale("s1", { leadId: "x1", closerId: "amel" }),
      ...Array.from({ length: 10 }, (_, i) => sale(`t${i}`, { leadId: `y${i}`, closerId: "yacine", contributors: ["yacine"] })),
    ];
    const rows = employeeStats(
      perf({ staff: [staff("amel"), staff("yacine"), staff("rania")], assignments, sales }),
      DECEMBER,
      NOW,
    );
    expect(row(rows, "amel").conversionRate).toBe(1); // 1 of 1
    expect(row(rows, "yacine").conversionRate).toBe(0.5); // 10 of 20, team average ≈ 0.27
    // Raw rate would put amel first; the adjusted rate needs more than one lucky lead.
    expect(row(rows, "amel").adjustedConversion!).toBeLessThan(row(rows, "yacine").adjustedConversion!);
    const ranked = leaderboard(rows, "adjustedConversion");
    expect(ranked[0].staffId).toBe("yacine");
  });

  it("measures response time from assignment to the first attempt", () => {
    const rows = employeeStats(
      perf({
        assignments: [assignment("a1", "l1", "amel", "2026-12-02T09:00:00"), assignment("a2", "l2", "amel", "2026-12-02T10:00:00")],
        interactions: [interaction("i1", "l1", "amel", "2026-12-02T09:10:00"), interaction("i2", "l2", "amel", "2026-12-02T10:30:00", "no_answer")],
      }),
      DECEMBER,
      NOW,
    );
    expect(row(rows, "amel").avgResponseMinutes).toBe(20);
    expect(row(rows, "amel").contacted).toBe(1); // "no answer" is an attempt, not a contact
  });

  it("ignores cancelled registrations and ranks idle employees last without a rank", () => {
    const rows = employeeStats(perf({ sales: [sale("s1", { status: "cancelled" })] }), DECEMBER, NOW);
    expect(row(rows, "amel").conversions).toBe(0);
    expect(leaderboard(rows).every((r) => r.rank === null)).toBe(true);
  });

  it("gives tied employees the same rank", () => {
    const sales = [sale("s1", { closerId: "amel", contributors: [] }), sale("s2", { leadId: "l2", closerId: "yacine", contributors: [] })];
    const ranked = leaderboard(employeeStats(perf({ sales }), DECEMBER, NOW), "conversions");
    expect(ranked.map((r) => r.rank)).toEqual([1, 1]);
  });

  it("tracks targets and awards achievements from the records", () => {
    const member = staff("amel", "sales", { targetSales: 2 });
    const sales = [sale("s1"), sale("s2", { leadId: "l2" })];
    const month = employeeStats(perf({ staff: [member], sales }), DECEMBER, NOW);
    expect(targetProgress(member, month[0]).sales).toEqual({ done: 2, target: 2, ratio: 1 });
    const badges = achievementsFor("amel", { allTime: month, month, week: month, member });
    expect(badges).toEqual(expect.arrayContaining(["first_sale", "top_closer", "target_hit"]));
    expect(badges).not.toContain("five_in_month");
  });
});

// ── Analytics ───────────────────────────────────────────────────────────────
describe("analytics", () => {
  it("builds the funnel so a registered lead also counts as contacted and interested", () => {
    const steps = funnel([
      lead("a"),
      lead("b", { status: "contacted", firstAttemptAt: iso("2026-12-02T10:00:00") }),
      lead("c", { status: "converted", qualifiedAt: iso("2026-12-02T10:00:00"), convertedAt: iso("2026-12-03T10:00:00") }),
    ]);
    expect(steps.map((s) => s.count)).toEqual([3, 2, 1, 1, 1]);
  });

  it("separates revenue, collected cash and what is still owed", () => {
    const sales = [sale("s1"), sale("s2", { status: "cancelled" }), sale("s3", { registrationDate: "2026-11-02", amountDzd: 45000, paidDzd: 45000 })];
    expect(salesSummary(sales, DECEMBER)).toEqual({ registrations: 1, revenue: 65000, collected: 20000, outstanding: 45000, unverified: 1 });
  });

  it("analyses lost leads with an estimate kept apart from real revenue", () => {
    const data = {
      leads: [
        lead("a", { status: "lost", lostReason: "price_too_high", lostAt: iso("2026-12-02T10:00:00") }),
        lead("b", { status: "lost", lostReason: "price_too_high", lostAt: iso("2026-12-03T10:00:00"), estimatedValueDzd: 50000 }),
        lead("c", { status: "lost", lostReason: "no_response", lostAt: iso("2026-11-03T10:00:00") }),
        lead("d", { status: "converted", convertedAt: iso("2026-12-03T10:00:00"), reactivatedCount: 1 }),
      ],
      followups: [],
      sales: [],
      courses: [course],
      staff: [staff("amel")],
      scoring: DEFAULT_SCORING,
    };
    const a = lostAnalysis(data, DECEMBER, "day");
    expect(a.total).toBe(2);
    expect(a.estimatedValue).toBe(65000 + 50000);
    expect(a.byReason).toEqual([{ key: "price_too_high", count: 2, value: 115000 }]);
    expect(a.lossRate).toBeCloseTo(2 / 3);
    expect(a.recovered).toBe(1);
  });

  it("builds continuous series and the previous period of the same length", () => {
    const points = series([{ at: "2026-12-02" }, { at: "2026-12-02" }], (x) => x.at, { from: "2026-12-01", to: "2026-12-03" }, "day");
    expect(points).toEqual([
      { key: "2026-12-01", value: 0 },
      { key: "2026-12-02", value: 2 },
      { key: "2026-12-03", value: 0 },
    ]);
    expect(previousRange({ from: "2026-12-01", to: "2026-12-10" })).toEqual({ from: "2026-11-21", to: "2026-11-30" });
  });

  it("computes medians", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});
