import { can, capabilitiesOf } from "~/lib/permissions";
import type {
  Activity,
  Assignment,
  AttributionChange,
  Course,
  FollowUp,
  Interaction,
  Lead,
  Payment,
  Sale,
  SessionUser,
  Staff,
} from "~/lib/types";
import { db } from "../db.server";
import { env } from "../env.server";
import { badRequest, forbidden, HttpError } from "../errors";
import { getSettings } from "../session.server";
import { adminProcedures } from "./admin";
import type { Ctx, RpcDef } from "./core";
import { courseProcedures } from "./courses";
import { leadProcedures } from "./leads";
import { performanceProcedures } from "./performance";
import { canSeeSale, saleProcedures } from "./sales";

const procedures: Record<string, RpcDef<any>> = {
  ...leadProcedures,
  ...saleProcedures,
  ...courseProcedures,
  ...performanceProcedures,
  ...adminProcedures,
};

/** Single entry point: authorise, validate, run. */
export async function callProcedure(name: string, ctx: Ctx, rawInput: unknown): Promise<unknown> {
  if (name === "snapshot") return snapshot(ctx.user);
  const procedure = procedures[name];
  if (!procedure) throw new HttpError(404, "unknown_procedure", "Unknown action");
  if (procedure.cap && !can(ctx.user, procedure.cap)) throw forbidden();
  const parsed = procedure.input.safeParse(rawInput ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw badRequest(issue?.message ?? "Invalid input", { field: issue?.path.join(".") ?? null });
  }
  return procedure.run(ctx, parsed.data);
}

/**
 * Everything the dashboard needs after sign-in, already filtered by permission:
 * a sales employee receives only their own leads and the registrations they are credited on.
 */
export async function snapshot(user: SessionUser) {
  const allLeads = can(user, "leads.view_all");
  const anyLeads = can(user, "leads.view");
  const [settings, staff, courses, leads, followups, sales, activity] = await Promise.all([
    getSettings(),
    db.list<Staff>("staff"),
    db.list<Course>("courses"),
    anyLeads ? db.list<Lead>("leads", allLeads ? {} : { where: { assignedTo: user.id } }) : Promise.resolve([] as Lead[]),
    anyLeads
      ? db.list<FollowUp>("followups", allLeads ? {} : { where: { assignedTo: user.id } })
      : Promise.resolve([] as FollowUp[]),
    db.list<Sale>("sales", { orderBy: "registrationDate", desc: true }),
    db.list<Activity>("activity", { orderBy: "createdAt", desc: true, limit: 2000 }),
  ]);

  const leadIds = new Set(leads.map((l) => l.id));
  const [interactions, assignments] = anyLeads
    ? await Promise.all([db.list<Interaction>("interactions"), db.list<Assignment>("assignments")])
    : [[] as Interaction[], [] as Assignment[]];

  const visibleSales = sales.filter((s) => canSeeSale(user, s));
  const saleIds = new Set(visibleSales.map((s) => s.id));
  const finance = can(user, "finance.view");
  const [payments, attributionChanges] = visibleSales.length
    ? await Promise.all([db.list<Payment>("payments"), db.list<AttributionChange>("attribution_changes")])
    : [[] as Payment[], [] as AttributionChange[]];

  const showEmails = can(user, "team.view");
  const everything = can(user, "activity.view_all");
  return {
    me: user,
    capabilities: capabilitiesOf(user),
    settings,
    staff: staff.map((s) =>
      showEmails ? s : { ...s, email: "", lastLoginAt: null, extraCaps: [], targetRevenueDzd: s.id === user.id ? s.targetRevenueDzd : 0 },
    ),
    courses,
    leads,
    followups,
    interactions: allLeads ? interactions : interactions.filter((i) => leadIds.has(i.leadId)),
    assignments: allLeads ? assignments : assignments.filter((a) => leadIds.has(a.leadId)),
    // Commission is personal: others' amounts are hidden from employees without finance access.
    sales: finance ? visibleSales : visibleSales.map((s) => (s.closerId === user.id ? s : { ...s, commissionDzd: 0 })),
    payments: payments.filter((p) => saleIds.has(p.saleId)),
    attributionChanges: attributionChanges.filter((c) => saleIds.has(c.saleId)),
    activity: (everything ? activity : activity.filter((a) => a.actorId === user.id || a.visibleTo.includes(user.id))).slice(0, 300),
    server: { driver: db.kind, demoTools: env.demoTools, time: new Date().toISOString() },
  };
}

export type Snapshot = Awaited<ReturnType<typeof snapshot>>;
