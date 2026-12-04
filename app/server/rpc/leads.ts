import { z } from "zod";
import {
  CHANNELS,
  isOpen,
  isSuccessful,
  LEAD_SOURCES,
  LOST_REASONS,
  MANUAL_STATUSES,
  OUTCOMES,
  PRIORITIES,
  QUALIFIED_STATUSES,
  type LeadStatus,
} from "~/lib/constants";
import { leadName } from "~/lib/format";
import { can } from "~/lib/permissions";
import { normalizeDzPhone } from "~/lib/phone";
import type {
  Activity,
  Assignment,
  AttributionChange,
  Course,
  FollowUp,
  Interaction,
  Lead,
  Message,
  Sale,
  SessionUser,
  Settings,
  Staff,
} from "~/lib/types";
import { logActivity } from "../activity.server";
import { db } from "../db.server";
import { badRequest, forbidden, HttpError, notFound } from "../errors";
import {
  activeStaff,
  addContributors,
  assignLead,
  syncNextFollowUp,
  upsertLeadFromInquiry,
  withLock,
} from "../leads.server";
import { getSettings } from "../session.server";
import { leadFor, rpc, zId, zIsoDate, zMoney, zNullableText, zReason, zText } from "./core";

const graceMs = (settings: Settings) => Math.max(0, Number(settings.scoring.graceMinutes) || 0) * 60_000;
const isOverdue = (followUp: Pick<FollowUp, "dueAt">, settings: Settings, at = Date.now()) =>
  new Date(followUp.dueAt).getTime() + graceMs(settings) < at;

const zNext = z.object({
  dueAt: zIsoDate,
  channel: z.enum(CHANNELS).default("call"),
  note: zNullableText(1000).optional(),
});

/**
 * Every open lead needs a planned next step. Call it before writing anything;
 * `completing` is a follow-up the action is about to close.
 */
async function assertNextStep(lead: Lead, planningOne: boolean, completing?: string) {
  if (!isOpen(lead.status) || planningOne) return;
  const pending = await db.list<FollowUp>("followups", { where: { leadId: lead.id, status: "pending" } });
  if (!pending.some((f) => f.id !== completing)) {
    throw new HttpError(409, "next_step_required", "Plan the next follow-up for this lead before saving", { field: "next" });
  }
}

/** Status change with its side effects (qualification credit, activity log). Converted and Lost have their own actions. */
async function changeStatus(user: SessionUser, lead: Lead, status: LeadStatus): Promise<Lead> {
  if (lead.status === status) return lead;
  if (!MANUAL_STATUSES.includes(status)) throw badRequest("This status is set by its own action", { field: "status" });
  if (!isOpen(lead.status)) throw new HttpError(409, "lead_closed", "Reactivate this lead before changing its status");
  const patch: Record<string, unknown> = { status, lastActivityAt: new Date().toISOString() };
  if (QUALIFIED_STATUSES.includes(status) && !lead.qualifiedAt) {
    patch.qualifiedAt = new Date().toISOString();
    patch.qualifiedBy = user.id;
  }
  const updated = await db.update<Lead>("leads", lead.id, patch);
  await logActivity({
    actor: user,
    action: "status_changed",
    entityType: "lead",
    lead: updated,
    description: `Status changed from ${lead.status} to ${status}`,
    meta: { from: lead.status, to: status, qualified: !!patch.qualifiedAt },
  });
  return updated;
}

async function createFollowUp(
  user: SessionUser,
  lead: Lead,
  next: z.infer<typeof zNext>,
  assignedTo: string | null,
): Promise<FollowUp> {
  if (new Date(next.dueAt).getTime() < Date.now() - 5 * 60_000) {
    throw badRequest("The next follow-up must be in the future", { field: "next.dueAt" });
  }
  const owner = assignedTo ?? lead.assignedTo ?? user.id;
  const assignee = await activeStaff(owner);
  const followUp = await db.create<FollowUp>("followups", {
    leadId: lead.id,
    assignedTo: owner,
    dueAt: new Date(next.dueAt).toISOString(),
    channel: next.channel,
    note: next.note ?? null,
    status: "pending",
    completedAt: null,
    completedBy: null,
    outcome: null,
    onTime: null,
    wasOverdue: false,
    createdBy: user.id,
    isDemo: lead.isDemo,
  });
  await logActivity({
    actor: user,
    action: "followup_scheduled",
    entityType: "followup",
    entityId: followUp.id,
    lead,
    description: `Follow-up (${followUp.channel}) planned for ${assignee.name}`,
    meta: { dueAt: followUp.dueAt, channel: followUp.channel, assigneeName: assignee.name },
    visibleTo: [owner],
  });
  return followUp;
}

async function loadFollowUp(user: SessionUser, id: string): Promise<{ followUp: FollowUp; lead: Lead }> {
  const followUp = await db.get<FollowUp>("followups", id);
  if (!followUp) throw notFound("Follow-up");
  const lead = await leadFor(user, followUp.leadId);
  if (!can(user, "leads.view_all") && followUp.assignedTo !== user.id) {
    throw forbidden("This follow-up is not assigned to you");
  }
  return { followUp, lead };
}

const detailsPatch = z
  .object({
    displayName: zNullableText(160),
    email: z.union([z.string().trim().toLowerCase().email().max(190), z.literal(""), z.null()]).transform((v) => v || null),
    courseId: zId.nullable(),
    priority: z.enum(PRIORITIES),
    source: z.enum(LEAD_SOURCES),
    estimatedValueDzd: zMoney.nullable(),
    campaign: zNullableText(160),
    referredBy: zNullableText(160),
    notes: zNullableText(5000),
    tags: z.array(zText(40).min(1)).max(20),
  })
  .partial();

export const leadProcedures = {
  // ── Creating ──────────────────────────────────────────────────────────────
  "leads.create": rpc({
    cap: "leads.create",
    input: z.object({
      phone: zText(30).min(6),
      name: zNullableText(160).optional(),
      email: zNullableText(190).optional(),
      courseId: zId.nullable().optional(),
      source: z.enum(LEAD_SOURCES).default("manual"),
      priority: z.enum(PRIORITIES).default("normal"),
      estimatedValueDzd: zMoney.nullable().optional(),
      campaign: zNullableText(160).optional(),
      referredBy: zNullableText(160).optional(),
      note: zNullableText(2000).optional(),
      /** Managers: an employee, null for "leave unassigned", undefined for round-robin. */
      assignedTo: zId.nullable().optional(),
      next: zNext.optional(),
    }),
    async run({ user }, input) {
      const phone = normalizeDzPhone(input.phone);
      if (!phone) throw badRequest("Enter a valid phone number", { field: "phone" });
      const [existing] = await db.list<Lead>("leads", { where: { phone }, limit: 1 });
      if (existing) {
        const owner = existing.assignedTo ? await db.get<Staff>("staff", existing.assignedTo) : null;
        throw new HttpError(409, "lead_exists", "A lead with this phone number already exists", {
          id: existing.id,
          name: leadName(existing),
          owner: owner?.name ?? null,
          status: existing.status,
          canOpen: can(user, "leads.view_all") || existing.assignedTo === user.id,
        });
      }
      if (input.courseId && !(await db.get<Course>("courses", input.courseId))) throw notFound("Course");
      // Sales employees keep what they create; managers choose, or leave it to the rotation.
      const settings = await getSettings();
      let assignedTo: string | null | undefined = user.id;
      if (can(user, "leads.assign")) assignedTo = input.assignedTo;
      const { lead } = await upsertLeadFromInquiry({
        phone,
        name: input.name ?? null,
        email: input.email ?? null,
        source: input.source,
        courseId: input.courseId ?? null,
        priority: input.priority,
        estimatedValueDzd: input.estimatedValueDzd ?? null,
        campaign: input.campaign ?? null,
        referredBy: input.referredBy ?? null,
        notes: input.note ?? null,
        assignedTo: assignedTo ?? null,
        actor: user,
        settings: assignedTo === undefined ? settings : { ...settings, autoAssign: "off" },
      });
      if (input.next && lead.assignedTo) await createFollowUp(user, lead, input.next, lead.assignedTo);
      return syncNextFollowUp((await db.get<Lead>("leads", lead.id))!);
    },
  }),

  /** Quick duplicate check while typing a phone number. Reveals only what the user may see. */
  "leads.checkPhone": rpc({
    cap: "leads.create",
    input: z.object({ phone: zText(30) }),
    async run({ user }, { phone: raw }) {
      const phone = normalizeDzPhone(raw);
      if (!phone) return { valid: false, exists: false };
      const [existing] = await db.list<Lead>("leads", { where: { phone }, limit: 1 });
      if (!existing) return { valid: true, exists: false, phone };
      const visible = can(user, "leads.view_all") || existing.assignedTo === user.id;
      const owner = existing.assignedTo ? await db.get<Staff>("staff", existing.assignedTo) : null;
      return {
        valid: true,
        exists: true,
        phone,
        id: visible ? existing.id : null,
        name: visible ? leadName(existing) : null,
        owner: owner?.name ?? null,
        status: existing.status,
      };
    },
  }),

  // ── Details and status ────────────────────────────────────────────────────
  "leads.update": rpc({
    input: z.object({ id: zId, patch: detailsPatch }),
    async run({ user }, { id, patch }) {
      const lead = await leadFor(user, id);
      const changes: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(patch)) {
        const current = (lead as unknown as Record<string, unknown>)[key];
        if (JSON.stringify(current ?? null) !== JSON.stringify(value ?? null)) changes[key] = value;
      }
      if (!Object.keys(changes).length) return lead;
      if (changes.courseId && !(await db.get<Course>("courses", changes.courseId as string))) throw notFound("Course");
      changes.lastActivityAt = new Date().toISOString();
      const updated = await db.update<Lead>("leads", id, changes);
      const fields = Object.keys(changes).filter((k) => k !== "lastActivityAt");
      await logActivity({
        actor: user,
        action: "lead_updated",
        entityType: "lead",
        lead: updated,
        description: `Lead details updated (${fields.join(", ")})`,
        meta: { fields },
      });
      return updated;
    },
  }),

  "leads.setStatus": rpc({
    input: z.object({ id: zId, status: z.enum(MANUAL_STATUSES as [LeadStatus, ...LeadStatus[]]), next: zNext.optional() }),
    async run({ user }, input) {
      return withLock(input.id, async () => {
        const lead = await leadFor(user, input.id);
        await assertNextStep(lead, !!input.next);
        let updated = await changeStatus(user, lead, input.status);
        if (input.next) await createFollowUp(user, updated, input.next, updated.assignedTo);
        updated = await syncNextFollowUp((await db.get<Lead>("leads", updated.id))!);
        return updated;
      });
    },
  }),

  "leads.markRead": rpc({
    input: z.object({ id: zId }),
    async run({ user }, { id }) {
      const lead = await leadFor(user, id);
      if (!lead.unreadCount) return lead;
      return db.update<Lead>("leads", id, { unreadCount: 0 });
    },
  }),

  // ── The daily action: record a contact, its outcome and the next step ──────
  "leads.logContact": rpc({
    input: z.object({
      leadId: zId,
      channel: z.enum(CHANNELS),
      outcome: z.enum(OUTCOMES),
      note: zNullableText(2000).optional(),
      /** The follow-up this contact completes, if any. */
      followupId: zId.optional(),
      status: z.enum(MANUAL_STATUSES as [LeadStatus, ...LeadStatus[]]).optional(),
      next: zNext.optional(),
    }),
    async run({ user }, input) {
      return withLock(input.leadId, async () => {
        let lead = await leadFor(user, input.leadId);
        if (!isOpen(lead.status)) throw new HttpError(409, "lead_closed", "Reactivate this lead before working on it");
        // Checked before anything is written, so a refusal leaves no half-saved contact behind.
        await assertNextStep(lead, !!input.next, input.followupId);
        const settings = await getSettings();
        const now = new Date();
        const nowIso = now.toISOString();

        let completed: FollowUp | null = null;
        if (input.followupId) {
          const { followUp } = await loadFollowUp(user, input.followupId);
          if (followUp.leadId !== lead.id) throw badRequest("This follow-up belongs to another lead");
          if (followUp.status !== "pending") throw new HttpError(409, "followup_closed", "This follow-up is already closed");
          const late = isOverdue(followUp, settings, now.getTime());
          completed = await db.update<FollowUp>("followups", followUp.id, {
            status: "done",
            completedAt: nowIso,
            completedBy: user.id,
            outcome: input.outcome,
            onTime: !late,
            wasOverdue: followUp.wasOverdue || late,
          });
          await logActivity({
            actor: user,
            action: "followup_completed",
            entityType: "followup",
            entityId: followUp.id,
            lead,
            description: `Follow-up completed${late ? " late" : " on time"} (${input.outcome})`,
            meta: { onTime: !late, outcome: input.outcome, dueAt: followUp.dueAt },
          });
        }

        const interaction = await db.create<Interaction>(
          "interactions",
          {
            leadId: lead.id,
            staffId: user.id,
            channel: input.channel,
            outcome: input.outcome,
            note: input.note ?? null,
            followupId: completed?.id ?? null,
            at: nowIso,
            isDemo: lead.isDemo,
          },
          { userIds: lead.assignedTo ? [lead.assignedTo] : [] },
        );

        const patch: Record<string, unknown> = { lastActivityAt: nowIso };
        if (!lead.firstAttemptAt) patch.firstAttemptAt = nowIso;
        if (isSuccessful(input.outcome)) {
          patch.lastContactAt = nowIso;
          if (!lead.firstContactAt) patch.firstContactAt = nowIso;
        }
        lead = await addContributors(lead, [user.id], patch);
        await logActivity({
          actor: user,
          action: "interaction_logged",
          entityType: "interaction",
          entityId: interaction.id,
          lead,
          description: `${input.channel} — ${input.outcome}${input.note ? `: ${input.note.slice(0, 200)}` : ""}`,
          meta: { channel: input.channel, outcome: input.outcome },
        });

        // A first attempt moves a New lead to Contacted unless the employee chose another status.
        const status = input.status ?? (lead.status === "new" ? "contacted" : undefined);
        if (status) lead = await changeStatus(user, lead, status);
        if (input.next) await createFollowUp(user, lead, input.next, lead.assignedTo);
        lead = await syncNextFollowUp((await db.get<Lead>("leads", lead.id))!);
        return { lead, interaction, followUp: completed };
      });
    },
  }),

  // ── Ownership ─────────────────────────────────────────────────────────────
  "leads.assign": rpc({
    cap: "leads.assign",
    input: z.object({
      ids: z.array(zId).min(1).max(500),
      toId: zId.nullable(),
      reason: zNullableText(300).optional(),
    }),
    async run({ user }, input) {
      if (input.toId) await activeStaff(input.toId);
      const results: Lead[] = [];
      for (const id of input.ids) {
        const lead = await leadFor(user, id);
        if (lead.assignedTo === input.toId) {
          results.push(lead);
          continue;
        }
        const transfer = !!lead.assignedTo && !!input.toId;
        if (transfer && (input.reason ?? "").trim().length < 3) {
          throw badRequest("Please give the reason for the transfer", { field: "reason" });
        }
        const updated = await withLock(id, () =>
          assignLead({
            lead,
            toId: input.toId,
            actor: user,
            kind: input.toId ? (transfer ? "transfer" : "manual") : "unassign",
            reason: input.reason ?? null,
          }),
        );
        results.push(updated);
      }
      return results;
    },
  }),

  // ── Lost and recovered ────────────────────────────────────────────────────
  "leads.markLost": rpc({
    input: z.object({
      id: zId,
      reason: z.enum(LOST_REASONS),
      note: zNullableText(500).optional(),
    }),
    async run({ user }, input) {
      return withLock(input.id, async () => {
        const lead = await leadFor(user, input.id);
        if (!isOpen(lead.status)) throw new HttpError(409, "lead_closed", "Only an open lead can be marked as lost");
        if (input.reason === "other" && !input.note) {
          throw badRequest("Please explain why this lead was lost", { field: "note" });
        }
        const now = new Date().toISOString();
        const pending = await db.list<FollowUp>("followups", { where: { leadId: lead.id, status: "pending" } });
        const settings = await getSettings();
        for (const followUp of pending) {
          await db.update("followups", followUp.id, { status: "cancelled", wasOverdue: followUp.wasOverdue || isOverdue(followUp, settings) });
        }
        const updated = await db.update<Lead>("leads", lead.id, {
          status: "lost",
          lostReason: input.reason,
          lostNote: input.note ?? null,
          lostAt: now,
          lostBy: user.id,
          nextFollowUpAt: null,
          lastActivityAt: now,
        });
        await logActivity({
          actor: user,
          action: "lead_lost",
          entityType: "lead",
          lead: updated,
          description: `Marked as lost: ${input.reason}${input.note ? ` — ${input.note}` : ""}`,
          meta: { from: lead.status, reason: input.reason, note: input.note ?? null, estimatedValueDzd: lead.estimatedValueDzd },
        });
        return updated;
      });
    },
  }),

  "leads.reactivate": rpc({
    cap: "leads.reactivate",
    input: z.object({
      id: zId,
      reason: zReason,
      assignTo: zId.nullable().optional(),
      next: zNext,
    }),
    async run({ user }, input) {
      return withLock(input.id, async () => {
        let lead = await leadFor(user, input.id);
        if (lead.status !== "lost") throw new HttpError(409, "not_lost", "Only a lost lead can be reactivated");
        const toId = input.assignTo === undefined ? lead.assignedTo : input.assignTo;
        if (!toId) throw badRequest("Choose who will follow up with this lead", { field: "assignTo" });
        if (toId !== lead.assignedTo && !can(user, "leads.assign")) throw forbidden("Only managers can reassign leads");
        // Lost reason and date stay on the record as the last loss; the history keeps every step.
        const extraPatch = { status: "follow_up", reactivatedCount: (lead.reactivatedCount ?? 0) + 1 };
        lead = await assignLead({ lead, toId, actor: user, kind: "reactivation", reason: input.reason, extraPatch });
        await logActivity({
          actor: user,
          action: "lead_reactivated",
          entityType: "lead",
          lead,
          description: `Lead reactivated: ${input.reason}`,
          meta: { reason: input.reason, previousLostReason: lead.lostReason, to: toId },
          visibleTo: [toId],
        });
        await createFollowUp(user, lead, input.next, toId);
        return syncNextFollowUp((await db.get<Lead>("leads", lead.id))!);
      });
    },
  }),

  "leads.delete": rpc({
    cap: "leads.delete",
    input: z.object({ id: zId, reason: zReason }),
    async run({ user }, { id, reason }) {
      const lead = await leadFor(user, id);
      const [sale] = await db.list<Sale>("sales", { where: { leadId: id }, limit: 1 });
      const [interaction] = await db.list<Interaction>("interactions", { where: { leadId: id }, limit: 1 });
      // A loss or a reactivation is history too: deleting would erase lost-sales analytics.
      if (sale || interaction || lead.lostAt || lead.reactivatedCount) {
        throw new HttpError(409, "lead_has_history", "This lead has a work history and cannot be deleted. Mark it as lost instead.");
      }
      for (const m of await db.list<Message>("messages", { where: { leadId: id } })) await db.remove("messages", m, { silent: true });
      for (const f of await db.list<FollowUp>("followups", { where: { leadId: id } })) await db.remove("followups", f);
      await db.remove("leads", lead);
      await logActivity({
        actor: user,
        action: "lead_deleted",
        entityType: "lead",
        entityId: id,
        description: `Lead ${leadName(lead)} deleted: ${reason}`,
        meta: { reason, phone: lead.phone },
        isDemo: lead.isDemo,
      });
      return { ok: true };
    },
  }),

  /** Everything that happened to one lead, newest last. */
  "leads.timeline": rpc({
    input: z.object({ leadId: zId }),
    async run({ user }, { leadId }) {
      await leadFor(user, leadId);
      const [messages, interactions, assignments, followups, activity, sales] = await Promise.all([
        db.list<Message>("messages", { where: { leadId }, orderBy: "timestamp" }),
        db.list<Interaction>("interactions", { where: { leadId }, orderBy: "at" }),
        db.list<Assignment>("assignments", { where: { leadId } }),
        db.list<FollowUp>("followups", { where: { leadId }, orderBy: "dueAt" }),
        db.list<Activity>("activity", { where: { leadId }, orderBy: "createdAt" }),
        db.list<Sale>("sales", { where: { leadId } }),
      ]);
      const corrections = sales.length
        ? (await Promise.all(sales.map((s) => db.list<AttributionChange>("attribution_changes", { where: { saleId: s.id } })))).flat()
        : [];
      return {
        messages: messages.filter((m) => m.processed),
        interactions,
        assignments,
        followups,
        activity,
        sales: can(user, "finance.view") ? sales : sales.map((s) => ({ ...s, commissionDzd: s.closerId === user.id ? s.commissionDzd : 0 })),
        corrections,
      };
    },
  }),

  "messages.list": rpc({
    input: z.object({ leadId: zId }),
    async run({ user }, { leadId }) {
      await leadFor(user, leadId);
      const messages = await db.list<Message>("messages", { where: { leadId }, orderBy: "timestamp" });
      return messages.filter((m) => m.processed);
    },
  }),

  // ── Follow-ups ────────────────────────────────────────────────────────────
  "followups.create": rpc({
    input: z.object({ leadId: zId, next: zNext, assignedTo: zId.nullable().optional() }),
    async run({ user }, input) {
      const lead = await leadFor(user, input.leadId);
      if (!isOpen(lead.status)) throw new HttpError(409, "lead_closed", "Reactivate this lead before planning a follow-up");
      let owner = input.assignedTo ?? lead.assignedTo ?? user.id;
      if (!can(user, "leads.assign")) owner = lead.assignedTo ?? user.id;
      const followUp = await createFollowUp(user, lead, input.next, owner);
      await syncNextFollowUp(lead);
      return followUp;
    },
  }),

  "followups.reschedule": rpc({
    input: z.object({ id: zId, dueAt: zIsoDate, reason: zNullableText(300).optional() }),
    async run({ user }, input) {
      const { followUp, lead } = await loadFollowUp(user, input.id);
      if (followUp.status !== "pending") throw new HttpError(409, "followup_closed", "This follow-up is already closed");
      if (new Date(input.dueAt).getTime() < Date.now() - 5 * 60_000) throw badRequest("Choose a time in the future", { field: "dueAt" });
      const settings = await getSettings();
      const late = isOverdue(followUp, settings);
      if (late && (input.reason ?? "").trim().length < 3) {
        throw badRequest("This follow-up is overdue: please say why it is being moved", { field: "reason" });
      }
      // Moving a deadline never hides that it was missed.
      const updated = await db.update<FollowUp>("followups", followUp.id, {
        dueAt: new Date(input.dueAt).toISOString(),
        wasOverdue: followUp.wasOverdue || late,
      });
      await syncNextFollowUp(lead);
      await logActivity({
        actor: user,
        action: "followup_rescheduled",
        entityType: "followup",
        entityId: followUp.id,
        lead,
        description: `Follow-up moved${late ? " after its deadline" : ""}${input.reason ? `: ${input.reason}` : ""}`,
        meta: { from: followUp.dueAt, to: updated.dueAt, wasOverdue: late, reason: input.reason ?? null },
      });
      return updated;
    },
  }),

  "followups.cancel": rpc({
    input: z.object({ id: zId, reason: zReason }),
    async run({ user }, input) {
      const { followUp, lead } = await loadFollowUp(user, input.id);
      if (followUp.status !== "pending") throw new HttpError(409, "followup_closed", "This follow-up is already closed");
      const settings = await getSettings();
      const updated = await db.update<FollowUp>("followups", followUp.id, {
        status: "cancelled",
        wasOverdue: followUp.wasOverdue || isOverdue(followUp, settings),
      });
      const refreshed = await syncNextFollowUp(lead);
      if (isOpen(refreshed.status) && !refreshed.nextFollowUpAt) {
        // Undo: an open lead may not be left without a next step.
        await db.update("followups", followUp.id, { status: "pending", wasOverdue: followUp.wasOverdue });
        await syncNextFollowUp(refreshed);
        throw new HttpError(409, "next_step_required", "Plan another follow-up first: this lead would have no next step");
      }
      await logActivity({
        actor: user,
        action: "followup_cancelled",
        entityType: "followup",
        entityId: followUp.id,
        lead,
        description: `Follow-up cancelled: ${input.reason}`,
        meta: { dueAt: followUp.dueAt, reason: input.reason },
      });
      return updated;
    },
  }),
};
