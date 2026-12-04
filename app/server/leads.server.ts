import { createHash, randomUUID } from "node:crypto";
import type { AssignmentKind, LeadSource, Priority } from "~/lib/constants";
import { leadName } from "~/lib/format";
import type { Assignment, Course, FollowUp, Lead, Message, SessionUser, Settings, Staff } from "~/lib/types";
import { logActivity, SYSTEM_ACTOR } from "./activity.server";
import { db } from "./db.server";
import { badRequest } from "./errors";
import { evalScript, KEY_PREFIX, redis, redisConfigured } from "./redis.server";
import { ConflictError } from "./store/index.server";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

/**
 * Deterministic ids make duplicates impossible at the storage level:
 * two requests for the same phone number target the same row, and the second
 * insert is rejected with a conflict.
 */
export const leadIdForPhone = (phoneE164: string) => `l${hash(`phone:${phoneE164}`).slice(0, 31)}`;
export const leadIdForUser = (userId: string) => `l${hash(`bsuid:${userId}`).slice(0, 31)}`;
export const messageIdFor = (waMessageId: string) => `m${hash(waMessageId).slice(0, 31)}`;
export const eventIdFor = (rawBody: string) => `e${hash(rawBody).slice(0, 31)}`;

// ── Per-lead serialisation ──────────────────────────────────────────────────
// Within one process: a promise chain per key. Across serverless instances
// (Redis configured): additionally a short Redis lock, released by its owner only.
const holder = globalThis as unknown as { __crmLocks?: Map<string, Promise<unknown>> };
const locks = (holder.__crmLocks ??= new Map());
export async function withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  const run = previous.catch(() => {}).then(() => (redisConfigured() ? withRedisLock(key, task) : task()));
  locks.set(key, run);
  try {
    return await run;
  } finally {
    if (locks.get(key) === run) locks.delete(key);
  }
}

const RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;
async function withRedisLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const client = await redis();
  const lockKey = `${KEY_PREFIX}lock:${key}`;
  const token = randomUUID();
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const taken = await client.set(lockKey, token, { condition: "NX", expiration: { type: "PX", value: 20_000 } });
    if (taken) break;
    await new Promise((r) => setTimeout(r, 60 + Math.random() * 60));
  }
  try {
    return await task();
  } finally {
    await evalScript(RELEASE, [lockKey], [token]).catch(() => {});
  }
}

export function blankLead(now = new Date().toISOString()): Omit<Lead, "id" | "createdAt" | "updatedAt"> {
  return {
    phone: null,
    displayName: null,
    email: null,
    courseId: null,
    source: "manual",
    status: "new",
    priority: "normal",
    originalOwnerId: null,
    assignedTo: null,
    assignedAt: null,
    contributors: [],
    firstAttemptAt: null,
    firstContactAt: null,
    lastContactAt: null,
    lastActivityAt: now,
    nextFollowUpAt: null,
    qualifiedAt: null,
    qualifiedBy: null,
    convertedAt: null,
    estimatedValueDzd: null,
    lostReason: null,
    lostNote: null,
    lostAt: null,
    lostBy: null,
    reactivatedCount: 0,
    campaign: null,
    utmSource: null,
    utmContent: null,
    referredBy: null,
    adId: null,
    adTitle: null,
    ctwaClid: null,
    refCode: null,
    waUserId: null,
    waName: null,
    waUsername: null,
    firstMessage: null,
    lastMessageText: null,
    lastMessageAt: null,
    lastMessageDirection: null,
    lastInboundAt: null,
    lastOutboundAt: null,
    firstResponseAt: null,
    unreadCount: 0,
    profile: {},
    notes: null,
    tags: [],
    isDemo: false,
  };
}

/** WhatsApp sender: a phone number, a business-scoped user id, or both. */
export interface Identity {
  phone: string | null;
  userId: string | null;
  username?: string | null;
}

export async function findLead(identity: Identity): Promise<Lead | null> {
  if (identity.phone) {
    const byPhone = await db.get<Lead>("leads", leadIdForPhone(identity.phone));
    if (byPhone) return byPhone;
  }
  if (identity.userId) {
    const [byUser] = await db.list<Lead>("leads", { where: { waUserId: identity.userId }, limit: 1 });
    if (byUser) return byUser;
  }
  return null;
}

export const newLeadId = (identity: Identity) =>
  identity.phone ? leadIdForPhone(identity.phone) : leadIdForUser(identity.userId!);

export async function findCourseByRef(refCode: string | null): Promise<Course | null> {
  if (!refCode) return null;
  const [course] = await db.list<Course>("courses", { where: { refCode }, limit: 1 });
  return course ?? null;
}

export async function findCourseBySlug(slug: string | null | undefined): Promise<Course | null> {
  if (!slug) return null;
  const [course] = await db.list<Course>("courses", { where: { slug }, limit: 1 });
  return course ?? null;
}

export async function activeStaff(id: string): Promise<Staff> {
  const staff = await db.get<Staff>("staff", id);
  if (!staff || !staff.isActive) throw badRequest("The selected employee is not active", { field: "assignedTo" });
  return staff;
}

/** Round-robin across active sales employees who are in the rotation. */
export async function pickAssignee(settings: Settings): Promise<Staff | null> {
  if (settings.autoAssign !== "round_robin") return null;
  const pool = (await db.list<Staff>("staff", { orderBy: "createdAt" })).filter((s) => s.isActive && s.inRotation);
  if (!pool.length) return null;
  const cursor = Number(settings.assignCursor) || 0;
  const chosen = pool[cursor % pool.length];
  await db.update("settings", "academy", { assignCursor: (cursor + 1) % 1_000_000 }, { silent: true });
  return chosen;
}

/** Keeps `lead.nextFollowUpAt` equal to the earliest pending follow-up. */
export async function syncNextFollowUp(lead: Lead): Promise<Lead> {
  const pending = await db.list<FollowUp>("followups", { where: { leadId: lead.id, status: "pending" } });
  const next = pending.map((f) => f.dueAt).sort()[0] ?? null;
  if (next === lead.nextFollowUpAt) return lead;
  return db.update<Lead>("leads", lead.id, { nextFollowUpAt: next });
}

type Actor = SessionUser | typeof SYSTEM_ACTOR;
const actorId = (actor: Actor) => ("role" in actor ? actor.id : null);

/**
 * Gives a lead to an employee (or takes it away). The only place that changes
 * `assignedTo`: it records the change in the ownership history, keeps the
 * original owner, and moves the lead's pending follow-ups to the new owner.
 */
export async function assignLead(input: {
  lead: Lead;
  toId: string | null;
  actor: Actor;
  kind: AssignmentKind;
  reason?: string | null;
  extraPatch?: Record<string, unknown>;
}): Promise<Lead> {
  const { lead, toId, actor, kind } = input;
  const from = lead.assignedTo;
  if (from === toId && !input.extraPatch) return lead;
  const target = toId ? await activeStaff(toId) : null;
  const now = new Date().toISOString();

  const patch: Record<string, unknown> = { ...(input.extraPatch ?? {}), lastActivityAt: now };
  if (from !== toId) {
    patch.assignedTo = toId;
    patch.assignedAt = toId ? now : null;
    if (toId && !lead.originalOwnerId) patch.originalOwnerId = toId;
  }
  const updated = await db.update<Lead>("leads", lead.id, patch, { previousAssignee: from });
  if (from === toId) return updated;

  await db.create<Assignment>(
    "assignments",
    { leadId: lead.id, fromId: from, toId, byId: actorId(actor), kind, reason: input.reason?.trim() || null, isDemo: lead.isDemo },
    { userIds: [from, toId].filter((v): v is string => !!v) },
  );

  // Pending follow-ups follow the lead; completed ones stay credited to whoever did them.
  // One that is already overdue stays with the person who missed it (closed as missed),
  // and the new owner gets a fresh one: nobody inherits someone else's penalty.
  const settings = await db.get<Settings>("settings", "academy");
  const grace = Math.max(0, Number(settings?.scoring?.graceMinutes ?? 60)) * 60_000;
  const pending = await db.list<FollowUp>("followups", { where: { leadId: lead.id, status: "pending" } });
  for (const followUp of pending) {
    if (followUp.assignedTo === toId) continue;
    const overdue = new Date(followUp.dueAt).getTime() + grace < Date.now();
    if (!overdue) {
      await db.update("followups", followUp.id, { assignedTo: toId }, { previousAssignee: followUp.assignedTo });
      continue;
    }
    await db.update("followups", followUp.id, { status: "cancelled", wasOverdue: true });
    if (toId) {
      await db.create<FollowUp>("followups", {
        ...followUp,
        id: undefined,
        createdAt: undefined,
        updatedAt: undefined,
        assignedTo: toId,
        dueAt: new Date(Date.now() + 2 * 3_600_000).toISOString(),
        wasOverdue: false,
        createdBy: actorId(actor),
      });
    }
  }

  const fromName = from ? ((await db.get<Staff>("staff", from))?.name ?? "—") : null;
  await logActivity({
    actor,
    action: from && toId ? "lead_transferred" : "lead_assigned",
    entityType: "lead",
    lead: updated,
    description: target
      ? from
        ? `Lead transferred from ${fromName} to ${target.name}`
        : `Lead assigned to ${target.name}`
      : `Lead unassigned (was ${fromName})`,
    meta: { from, to: toId, fromName, toName: target?.name ?? null, kind, reason: input.reason ?? null },
    visibleTo: [from, toId].filter((v): v is string => !!v),
  });
  return updated;
}

/** Adds employees to the lead's contributors. The list only ever grows. */
export async function addContributors(lead: Lead, staffIds: string[], patch: Record<string, unknown> = {}): Promise<Lead> {
  const current = new Set(lead.contributors ?? []);
  const before = current.size;
  for (const id of staffIds) if (id) current.add(id);
  if (current.size === before && !Object.keys(patch).length) return lead;
  return db.update<Lead>("leads", lead.id, { ...patch, contributors: [...current] });
}

/** Sources picked from campaign parameters, so a Facebook ad that leads to the website counts as Facebook. */
export function sourceFromUtm(utmSource: string | null | undefined, fallback: LeadSource): LeadSource {
  const value = (utmSource ?? "").toLowerCase();
  if (/(^|[^a-z])(fb|facebook)/.test(value)) return "facebook";
  if (/(^|[^a-z])(ig|insta)/.test(value)) return "instagram";
  if (value.includes("whatsapp") || value === "wa") return "whatsapp";
  return fallback;
}

export interface InquiryInput {
  phone: string;
  name?: string | null;
  email?: string | null;
  source: LeadSource;
  courseId?: string | null;
  message?: string | null;
  campaign?: string | null;
  utmSource?: string | null;
  utmContent?: string | null;
  referredBy?: string | null;
  priority?: Priority;
  estimatedValueDzd?: number | null;
  profile?: Record<string, string>;
  notes?: string | null;
  /** Explicit owner (manual entry). Otherwise round-robin when enabled. */
  assignedTo?: string | null;
  fromWebsite?: boolean;
  isDemo?: boolean;
  actor: Actor;
  settings: Settings;
}

/**
 * Creates a lead, or — when the phone number is already known — updates the
 * existing one without overwriting anything an employee typed.
 * Returns `isNew: false` for a duplicate, so callers can tell the user.
 */
export async function upsertLeadFromInquiry(input: InquiryInput): Promise<{ lead: Lead; isNew: boolean }> {
  const id = leadIdForPhone(input.phone);
  return withLock(id, async () => {
    const now = new Date().toISOString();
    const name = input.name?.trim() || null;
    const text = input.message?.trim() || null;
    let lead = await db.get<Lead>("leads", id);
    let isNew = false;

    if (!lead) {
      const course = input.courseId ? await db.get<Course>("courses", input.courseId) : null;
      try {
        lead = await db.create<Lead>(
          "leads",
          {
            ...blankLead(now),
            phone: input.phone,
            displayName: name,
            email: input.email?.trim() || null,
            source: input.source,
            courseId: course?.id ?? null,
            priority: input.priority ?? "normal",
            estimatedValueDzd: input.estimatedValueDzd ?? course?.priceDzd ?? null,
            campaign: input.campaign?.trim() || null,
            utmSource: input.utmSource?.trim() || null,
            utmContent: input.utmContent?.trim() || null,
            referredBy: input.referredBy?.trim() || null,
            profile: input.profile ?? {},
            notes: input.notes ?? null,
            firstMessage: text,
            lastMessageText: text,
            lastMessageAt: text ? now : null,
            lastMessageDirection: text ? "inbound" : null,
            lastInboundAt: input.fromWebsite ? now : null,
            unreadCount: input.fromWebsite ? 1 : 0,
            isDemo: input.isDemo ?? false,
          },
          { id, notify: input.fromWebsite ? "new_lead" : undefined },
        );
        isNew = true;
        await logActivity({
          actor: input.actor,
          action: "lead_created",
          entityType: "lead",
          lead,
          description: `New lead ${leadName(lead)} (${input.source})${course ? ` for ${course.name}` : ""}`,
          meta: { source: input.source, courseId: course?.id ?? null },
        });
        const explicit = input.assignedTo ?? null;
        const assignee = explicit ? await activeStaff(explicit) : await pickAssignee(input.settings);
        if (assignee) {
          const self = "role" in input.actor && input.actor.id === assignee.id;
          lead = await assignLead({
            lead,
            toId: assignee.id,
            actor: explicit ? input.actor : SYSTEM_ACTOR,
            kind: explicit ? (self ? "self" : "manual") : "auto",
          });
        }
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;
        lead = await db.get<Lead>("leads", id);
      }
    }
    if (!lead) throw new Error("Lead could not be created");

    if (!isNew) {
      // Same person again: fill blanks only, and tell the owner.
      const patch: Record<string, unknown> = { lastActivityAt: now };
      if (!lead.displayName && name) patch.displayName = name;
      if (!lead.email && input.email) patch.email = input.email.trim();
      if (!lead.courseId && input.courseId) patch.courseId = input.courseId;
      if (!lead.campaign && input.campaign) patch.campaign = input.campaign;
      if (!lead.utmSource && input.utmSource) patch.utmSource = input.utmSource;
      if (input.profile && Object.keys(input.profile).length) patch.profile = { ...input.profile, ...(lead.profile ?? {}) };
      if (input.fromWebsite) {
        patch.unreadCount = (lead.unreadCount ?? 0) + 1;
        patch.lastInboundAt = now;
        if (text) Object.assign(patch, { lastMessageText: text, lastMessageAt: now, lastMessageDirection: "inbound" });
      }
      lead = await db.update<Lead>("leads", lead.id, patch, { notify: input.fromWebsite ? "new_message" : undefined });
      await logActivity({
        actor: input.actor,
        action: "lead_duplicate",
        entityType: "lead",
        lead,
        description: `${leadName(lead)} got in touch again (${input.source}); no duplicate was created`,
        meta: { source: input.source, status: lead.status },
      });
    }

    if (input.fromWebsite) {
      // Shown in the lead's timeline, clearly typed as a website form entry.
      const formId = `form-${randomUUID()}`;
      const lines = [text, ...Object.entries(input.profile ?? {}).map(([k, v]) => `${k}: ${v}`)].filter(Boolean);
      await db.create<Message>(
        "messages",
        {
          leadId: lead.id,
          waMessageId: formId,
          direction: "inbound",
          type: "website_form",
          body: lines.join("\n"),
          timestamp: now,
          status: null,
          referral: null,
          isDemo: lead.isDemo,
          isHistory: false,
          processed: true,
        },
        { id: messageIdFor(formId), userIds: lead.assignedTo ? [lead.assignedTo] : [] },
      );
    }
    return { lead, isNew };
  });
}
