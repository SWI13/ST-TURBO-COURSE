import { z } from "zod";
import { isOpen, PAYMENT_KINDS, PAYMENT_METHODS, type PaymentStatus } from "~/lib/constants";
import { dayKey, leadName } from "~/lib/format";
import { can } from "~/lib/permissions";
import type { AttributionChange, Course, FollowUp, Lead, Payment, Sale, SessionUser, Staff } from "~/lib/types";
import { logActivity } from "../activity.server";
import { db } from "../db.server";
import { badRequest, forbidden, HttpError, notFound } from "../errors";
import { activeStaff, addContributors, syncNextFollowUp, withLock } from "../leads.server";
import { getSettings } from "../session.server";
import { leadFor, rpc, zDay, zId, zMoney, zNullableText, zReason } from "./core";

export const paymentStatusOf = (amount: number, paid: number): PaymentStatus =>
  paid <= 0 ? "unpaid" : paid >= amount ? "paid" : "partial";

const commissionFor = (amount: number, percent: number) => Math.round((amount * Math.max(0, percent || 0)) / 100);

/** Who may see a registration: everyone with sales.view_all, else the people credited on it. */
export function canSeeSale(user: SessionUser, sale: Sale): boolean {
  return (
    can(user, "sales.view_all") ||
    sale.closerId === user.id ||
    sale.ownerAtClose === user.id ||
    sale.originalOwnerId === user.id ||
    (sale.contributors ?? []).includes(user.id)
  );
}

async function saleFor(user: SessionUser, id: string): Promise<Sale> {
  const sale = await db.get<Sale>("sales", id);
  if (!sale) throw notFound("Registration");
  if (!canSeeSale(user, sale)) throw forbidden("You are not credited on this registration");
  return sale;
}

/** Recomputes the paid total from the payment records: the only source of truth. */
async function refreshPaid(sale: Sale): Promise<Sale> {
  const payments = await db.list<Payment>("payments", { where: { saleId: sale.id } });
  const paid = payments.reduce((sum, p) => sum + (p.kind === "refund" ? -p.amountDzd : p.amountDzd), 0);
  return db.update<Sale>("sales", sale.id, { paidDzd: paid, paymentStatus: paymentStatusOf(sale.amountDzd, paid) });
}

const credited = (sale: Sale) =>
  [sale.closerId, sale.ownerAtClose, sale.originalOwnerId, ...(sale.contributors ?? [])].filter((v): v is string => !!v);

async function closerCandidate(id: string): Promise<Staff> {
  const staff = await activeStaff(id);
  if (staff.role === "accountant") throw badRequest("An accountant cannot be credited as the closer", { field: "closerId" });
  return staff;
}

export const saleProcedures = {
  /** Records a registration. The lead becomes Converted and every contribution is frozen on the record. */
  "sales.create": rpc({
    cap: "leads.view",
    input: z.object({
      leadId: zId,
      courseId: zId,
      amountDzd: zMoney,
      paidDzd: zMoney.default(0),
      method: z.enum(PAYMENT_METHODS).default("cash"),
      registrationDate: zDay.optional(),
      sessionLabel: zNullableText(120).optional(),
      closerId: zId.optional(),
      notes: zNullableText(2000).optional(),
    }),
    async run({ user }, input) {
      return withLock(input.leadId, async () => {
        let lead = await leadFor(user, input.leadId);
        if (lead.status === "lost") throw new HttpError(409, "lead_closed", "Reactivate this lead before registering it");
        const course = await db.get<Course>("courses", input.courseId);
        if (!course) throw notFound("Course");
        if (input.paidDzd > input.amountDzd) throw badRequest("The amount paid is higher than the price", { field: "paidDzd" });

        const existing = await db.list<Sale>("sales", { where: { leadId: lead.id, courseId: course.id, status: "active" } });
        if (existing.length) {
          throw new HttpError(409, "duplicate_sale", "This student is already registered in this course", { id: existing[0].id });
        }

        // Only managers may credit someone else; everyone else records their own closing.
        const closerId = input.closerId ?? user.id;
        if (closerId !== user.id && !can(user, "sales.verify")) {
          throw forbidden("Only a manager can credit the registration to another employee");
        }
        await closerCandidate(closerId);

        const settings = await getSettings();
        const now = new Date().toISOString();
        const contributors = [...new Set([...(lead.contributors ?? []), closerId])];
        const manager = can(user, "sales.verify");
        const sale = await db.create<Sale>("sales", {
          leadId: lead.id,
          courseId: course.id,
          studentName: leadName(lead).replace(/[⁦⁩]/g, ""),
          phone: lead.phone,
          registrationDate: input.registrationDate ?? dayKey(new Date()),
          sessionLabel: input.sessionLabel ?? null,
          amountDzd: input.amountDzd,
          paidDzd: 0,
          paymentStatus: "unpaid",
          status: "active",
          originalOwnerId: lead.originalOwnerId ?? lead.assignedTo ?? closerId,
          ownerAtClose: lead.assignedTo,
          contributors,
          closerId,
          commissionDzd: commissionFor(input.amountDzd, settings.commissionPercent),
          // A manager recording a sale vouches for it; otherwise a manager verifies it later.
          verified: manager,
          verifiedBy: manager ? user.id : null,
          verifiedAt: manager ? now : null,
          cancelledAt: null,
          cancelledBy: null,
          cancelReason: null,
          createdBy: user.id,
          notes: input.notes ?? null,
          isDemo: lead.isDemo,
        });

        let saved = sale;
        if (input.paidDzd > 0) {
          await db.create<Payment>(
            "payments",
            {
              saleId: sale.id,
              leadId: lead.id,
              kind: "payment",
              amountDzd: input.paidDzd,
              method: input.method,
              paidOn: sale.registrationDate,
              recordedBy: user.id,
              note: null,
              isDemo: lead.isDemo,
            },
            { userIds: credited(sale) },
          );
          saved = await refreshPaid(sale);
        }

        // The pipeline ends here: pending follow-ups are no longer needed.
        for (const f of await db.list<FollowUp>("followups", { where: { leadId: lead.id, status: "pending" } })) {
          await db.update("followups", f.id, { status: "cancelled" });
        }
        lead = await addContributors(lead, [closerId], {
          status: "converted",
          convertedAt: now,
          lastActivityAt: now,
          courseId: lead.courseId ?? course.id,
          ...(lead.qualifiedAt ? {} : { qualifiedAt: now, qualifiedBy: closerId }),
        });
        lead = await syncNextFollowUp(lead);

        const closer = await db.get<Staff>("staff", closerId);
        await logActivity({
          actor: user,
          action: "sale_created",
          entityType: "sale",
          entityId: sale.id,
          lead,
          description: `${saved.studentName} registered in ${course.name} — closed by ${closer?.name ?? "—"}`,
          meta: {
            courseId: course.id,
            amountDzd: sale.amountDzd,
            paidDzd: saved.paidDzd,
            closerId,
            originalOwnerId: sale.originalOwnerId,
            ownerAtClose: sale.ownerAtClose,
            contributors,
          },
          visibleTo: credited(sale),
        });
        return { sale: saved, lead };
      });
    },
  }),

  "sales.verify": rpc({
    cap: "sales.verify",
    input: z.object({ id: zId }),
    async run({ user }, { id }) {
      const sale = await saleFor(user, id);
      if (sale.status !== "active") throw new HttpError(409, "sale_cancelled", "This registration was cancelled");
      if (sale.verified) return sale;
      const updated = await db.update<Sale>("sales", id, { verified: true, verifiedBy: user.id, verifiedAt: new Date().toISOString() });
      await logActivity({
        actor: user,
        action: "sale_verified",
        entityType: "sale",
        entityId: id,
        lead: { id: sale.leadId, assignedTo: sale.ownerAtClose, isDemo: sale.isDemo },
        description: `Registration of ${sale.studentName} verified`,
        meta: { closerId: sale.closerId },
        visibleTo: credited(sale),
      });
      return updated;
    },
  }),

  /**
   * Corrects who closed a registration. The previous closer stays as a contributor,
   * contributions are only ever added, and the change is kept with its reason.
   */
  "sales.correctAttribution": rpc({
    cap: "sales.verify",
    input: z.object({
      id: zId,
      closerId: zId,
      addContributors: z.array(zId).max(20).default([]),
      reason: zReason,
    }),
    async run({ user }, input) {
      return withLock(`sale:${input.id}`, async () => {
        const sale = await saleFor(user, input.id);
        if (sale.status !== "active") throw new HttpError(409, "sale_cancelled", "This registration was cancelled");
        const closer = await closerCandidate(input.closerId);
        for (const id of input.addContributors) await activeStaff(id);
        const before = new Set(sale.contributors ?? []);
        const contributors = [...new Set([...before, sale.closerId, input.closerId, ...input.addContributors])];
        const added = contributors.filter((id) => !before.has(id));
        if (input.closerId === sale.closerId && !added.length) return sale;

        const settings = await getSettings();
        await db.create<AttributionChange>(
          "attribution_changes",
          {
            saleId: sale.id,
            leadId: sale.leadId,
            fromCloserId: sale.closerId,
            toCloserId: input.closerId,
            addedContributors: added,
            reason: input.reason,
            byId: user.id,
            isDemo: sale.isDemo,
          },
          { userIds: [...credited(sale), input.closerId] },
        );
        const updated = await db.update<Sale>("sales", sale.id, {
          closerId: input.closerId,
          contributors,
          commissionDzd: commissionFor(sale.amountDzd, settings.commissionPercent),
          verified: true,
          verifiedBy: user.id,
          verifiedAt: new Date().toISOString(),
        });
        const lead = await db.get<Lead>("leads", sale.leadId);
        if (lead) await addContributors(lead, contributors);
        const previous = await db.get<Staff>("staff", sale.closerId);
        await logActivity({
          actor: user,
          action: "sale_attribution_corrected",
          entityType: "sale",
          entityId: sale.id,
          lead: { id: sale.leadId, assignedTo: sale.ownerAtClose, isDemo: sale.isDemo },
          description: `Closer of ${sale.studentName} changed from ${previous?.name ?? "—"} to ${closer.name}: ${input.reason}`,
          meta: { from: sale.closerId, to: input.closerId, added, reason: input.reason },
          visibleTo: [...credited(sale), input.closerId],
        });
        return updated;
      });
    },
  }),

  "sales.update": rpc({
    input: z.object({
      id: zId,
      amountDzd: zMoney.optional(),
      registrationDate: zDay.optional(),
      sessionLabel: zNullableText(120).optional(),
      notes: zNullableText(2000).optional(),
    }),
    async run({ user }, { id, ...patch }) {
      if (!can(user, "sales.verify") && !can(user, "payments.manage")) throw forbidden();
      const sale = await saleFor(user, id);
      if (sale.status !== "active") throw new HttpError(409, "sale_cancelled", "This registration was cancelled");
      const settings = await getSettings();
      const changes: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(patch)) {
        if (value !== undefined && (sale as unknown as Record<string, unknown>)[key] !== value) changes[key] = value;
      }
      if (!Object.keys(changes).length) return sale;
      if (changes.amountDzd !== undefined) {
        const amount = changes.amountDzd as number;
        changes.paymentStatus = paymentStatusOf(amount, sale.paidDzd);
        changes.commissionDzd = commissionFor(amount, settings.commissionPercent);
      }
      const updated = await db.update<Sale>("sales", id, changes);
      await logActivity({
        actor: user,
        action: "sale_updated",
        entityType: "sale",
        entityId: id,
        lead: { id: sale.leadId, assignedTo: sale.ownerAtClose, isDemo: sale.isDemo },
        description: `Registration of ${sale.studentName} updated (${Object.keys(patch).filter((k) => k in changes).join(", ")})`,
        meta: { before: Object.fromEntries(Object.keys(changes).map((k) => [k, (sale as unknown as Record<string, unknown>)[k]])), after: changes },
        visibleTo: credited(sale),
      });
      return updated;
    },
  }),

  "sales.cancel": rpc({
    cap: "sales.verify",
    input: z.object({ id: zId, reason: zReason }),
    async run({ user }, input) {
      return withLock(`sale:${input.id}`, async () => {
        const sale = await saleFor(user, input.id);
        if (sale.status === "cancelled") return sale;
        const now = new Date().toISOString();
        const updated = await db.update<Sale>("sales", sale.id, {
          status: "cancelled",
          cancelledAt: now,
          cancelledBy: user.id,
          cancelReason: input.reason,
        });
        // Back into the pipeline, with a follow-up for whoever owns the lead.
        let lead = await db.get<Lead>("leads", sale.leadId);
        if (lead) {
          const others = await db.list<Sale>("sales", { where: { leadId: lead.id, status: "active" } });
          if (!others.length && !isOpen(lead.status) && lead.status !== "lost") {
            lead = await db.update<Lead>("leads", lead.id, { status: "registration_pending", convertedAt: null, lastActivityAt: now });
            const owner = lead.assignedTo ?? sale.closerId;
            await db.create<FollowUp>("followups", {
              leadId: lead.id,
              assignedTo: owner,
              dueAt: new Date(Date.now() + 24 * 3_600_000).toISOString(),
              channel: "call",
              note: `Registration cancelled: ${input.reason}`,
              status: "pending",
              completedAt: null,
              completedBy: null,
              outcome: null,
              onTime: null,
              wasOverdue: false,
              createdBy: user.id,
              isDemo: lead.isDemo,
            });
            await syncNextFollowUp(lead);
          }
        }
        await logActivity({
          actor: user,
          action: "sale_cancelled",
          entityType: "sale",
          entityId: sale.id,
          lead: { id: sale.leadId, assignedTo: lead?.assignedTo ?? null, isDemo: sale.isDemo },
          description: `Registration of ${sale.studentName} cancelled: ${input.reason}`,
          meta: { reason: input.reason, amountDzd: sale.amountDzd, paidDzd: sale.paidDzd },
          visibleTo: credited(sale),
        });
        return updated;
      });
    },
  }),

  // ── Payments ──────────────────────────────────────────────────────────────
  "payments.create": rpc({
    cap: "payments.manage",
    input: z.object({
      saleId: zId,
      kind: z.enum(PAYMENT_KINDS).default("payment"),
      amountDzd: zMoney.refine((v) => v > 0, "Enter an amount"),
      method: z.enum(PAYMENT_METHODS),
      paidOn: zDay,
      note: zNullableText(500).optional(),
    }),
    async run({ user }, input) {
      return withLock(`sale:${input.saleId}`, async () => {
        const sale = await saleFor(user, input.saleId);
        if (input.kind === "payment" && sale.status !== "active") {
          throw new HttpError(409, "sale_cancelled", "This registration was cancelled; only refunds can be recorded");
        }
        if (input.kind === "payment" && sale.paidDzd + input.amountDzd > sale.amountDzd) {
          throw badRequest("This payment is more than the balance due", { field: "amountDzd" });
        }
        if (input.kind === "refund" && input.amountDzd > sale.paidDzd) {
          throw badRequest("The refund is more than what was paid", { field: "amountDzd" });
        }
        const payment = await db.create<Payment>(
          "payments",
          {
            saleId: sale.id,
            leadId: sale.leadId,
            kind: input.kind,
            amountDzd: input.amountDzd,
            method: input.method,
            paidOn: input.paidOn,
            recordedBy: user.id,
            note: input.note ?? null,
            isDemo: sale.isDemo,
          },
          { userIds: credited(sale) },
        );
        const updated = await refreshPaid(sale);
        await logActivity({
          actor: user,
          action: "payment_recorded",
          entityType: "payment",
          entityId: payment.id,
          lead: { id: sale.leadId, assignedTo: sale.ownerAtClose, isDemo: sale.isDemo },
          description: `${input.kind === "refund" ? "Refund" : "Payment"} of ${input.amountDzd} DZD for ${sale.studentName}`,
          meta: { kind: input.kind, amountDzd: input.amountDzd, method: input.method, saleId: sale.id, paidDzd: updated.paidDzd },
          visibleTo: credited(sale),
        });
        return { sale: updated, payment };
      });
    },
  }),

  "sales.history": rpc({
    input: z.object({ id: zId }),
    async run({ user }, { id }) {
      const sale = await saleFor(user, id);
      const [payments, corrections] = await Promise.all([
        db.list<Payment>("payments", { where: { saleId: id }, orderBy: "createdAt" }),
        db.list<AttributionChange>("attribution_changes", { where: { saleId: id }, orderBy: "createdAt" }),
      ]);
      return { sale, payments, corrections };
    },
  }),
};
