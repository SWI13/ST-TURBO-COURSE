import { randomBytes } from "node:crypto";
import {
  QUALIFIED_STATUSES,
  type Channel,
  type LeadSource,
  type LeadStatus,
  type LostReason,
  type Outcome,
  type PaymentMethod,
} from "~/lib/constants";
import { dayKey } from "~/lib/format";
import type { Course, Lead, Staff } from "~/lib/types";
import { db } from "./db.server";
import { blankLead, leadIdForPhone } from "./leads.server";
import { ConflictError, getStore } from "./store/index.server";
import { COLLECTIONS } from "./store/schema";

/**
 * Sample records for demonstrations and training. Everything is flagged
 * `isDemo: true` (sample employees use the reserved @demo.invalid domain), shown
 * with a "sample" badge, and removed in one click from Settings → Integrations.
 * Names, phone numbers and amounts are invented. Phone numbers use the
 * +213 555 00 range, which is not assigned to real subscribers in this demo.
 */

const DEMO_DOMAIN = "@demo.invalid";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const HISTORY_DAYS = 75;

/** Placeholder prices used for sample registrations only (real course prices are never changed). */
const SAMPLE_PRICE: Record<string, number> = { turbo: 65_000, electricity: 45_000, detailing: 38_000 };

// Deterministic pseudo-random numbers: the same sample set every time.
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function hasDemoData(): Promise<boolean> {
  const [lead] = await db.list<Lead>("leads", { where: { isDemo: true }, limit: 1 });
  return Boolean(lead);
}

export async function demoSeedLoaded(): Promise<boolean> {
  return (await db.list<Staff>("staff", { where: { email: `amel${DEMO_DOMAIN}` }, limit: 1 })).length > 0;
}

async function demoStaff(name: string, login: string, role: Staff["role"], extra: Partial<Staff> = {}): Promise<Staff> {
  const email = `${login}${DEMO_DOMAIN}`;
  const [existing] = await db.list<Staff>("staff", { where: { email }, limit: 1 });
  if (existing) return existing;
  // Random password nobody knows: the owner sets a real one from the Team page if needed.
  const auth = getStore().auth;
  let id: string;
  try {
    id = await auth.createUser(email, randomBytes(24).toString("base64url"), name);
  } catch (error) {
    const existingId = error instanceof ConflictError ? await auth.findUserIdByEmail(email) : null;
    if (!existingId) throw error;
    id = existingId;
  }
  return db.create<Staff>(
    "staff",
    {
      name,
      email,
      role,
      isActive: true,
      lastLoginAt: null,
      extraCaps: [],
      inRotation: role === "sales",
      targetSales: 0,
      targetRevenueDzd: 0,
      ...extra,
    },
    { id, silent: true },
  );
}

/** How each sample employee works: closing skill, follow-up discipline, speed. */
interface Profile {
  staff: Staff;
  close: number;
  discipline: number;
  responseMin: number;
}

const FIRST = ["Karim", "Amina", "Yacine", "Fatima", "Mohamed", "Nadia", "Abdelkader", "Samira", "Rachid", "Khadidja", "Imane", "Hichem", "Meriem", "Sofiane", "Lamia", "Walid", "Sabrina", "Nabil", "Houda", "Riad", "Ilyes", "Asma", "Mehdi", "Yasmine", "Adel", "Zineb", "Oussama", "Selma", "Farid", "Chaima"];
const LAST = ["Benali", "Hadj Ali", "Meziane", "Bouzid", "Cherif", "Belkacem", "Saadi", "Touati", "Mansouri", "Rahmani", "Larbi", "Aouadi", "Djebbar", "Ouali", "Ferhat", "Hamidi", "Kaci", "Boukhari", "Zerrouki", "Brahimi"];
const SOURCES: Array<[LeadSource, number]> = [
  ["facebook", 34], ["instagram", 20], ["whatsapp", 14], ["website", 16], ["referral", 8], ["walk_in", 5], ["phone", 3],
];
const CAMPAIGNS: Partial<Record<LeadSource, string[]>> = {
  facebook: ["Turbo — session de décembre", "Électricité auto — débutants", "Detailing — offre été"],
  instagram: ["Reel atelier turbo", "Story certificat"],
  website: ["Site — formulaire turbo", "Site — formulaire électricité"],
};
const LOST_MIX: Array<[LostReason, number]> = [
  ["price_too_high", 30], ["no_response", 26], ["schedule_unsuitable", 14], ["postponed", 12], ["competitor", 8], ["not_interested", 7], ["poor_followup", 2], ["other", 1],
];
const NOTES = [
  "Wants to know if accommodation is included.",
  "Asked for the next session date.",
  "Interested, will confirm after talking to his family.",
  "Asked about paying in two instalments.",
  "Already works in a garage, wants the certificate.",
  "Prefers to be called after 17:00.",
];

export async function loadDemoData(): Promise<{ leads: number; sales: number; staff: number }> {
  const random = rng(20261204);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  const weighted = <T>(list: Array<[T, number]>) => {
    const total = list.reduce((sum, [, w]) => sum + w, 0);
    let r = random() * total;
    for (const [value, w] of list) if ((r -= w) <= 0) return value;
    return list[0][0];
  };

  const manager = await demoStaff("Nassim (démo)", "nassim", "manager");
  const accountant = await demoStaff("Lynda (démo)", "lynda", "accountant");
  const team: Profile[] = [
    { staff: await demoStaff("Amel (démo)", "amel", "sales", { targetSales: 8, targetRevenueDzd: 450_000 }), close: 0.42, discipline: 0.92, responseMin: 12 },
    { staff: await demoStaff("Yacine (démo)", "yacine", "sales", { targetSales: 8, targetRevenueDzd: 450_000 }), close: 0.3, discipline: 0.7, responseMin: 45 },
    { staff: await demoStaff("Rania (démo)", "rania", "sales", { targetSales: 6, targetRevenueDzd: 350_000 }), close: 0.36, discipline: 0.85, responseMin: 25 },
    { staff: await demoStaff("Bilal (démo)", "bilal", "sales", { targetSales: 6, targetRevenueDzd: 350_000 }), close: 0.18, discipline: 0.45, responseMin: 180 },
  ];

  const courses = (await db.list<Course>("courses")).filter((c) => c.status === "active" && SAMPLE_PRICE[c.slug]);
  if (!courses.length) throw new Error("The starter courses are missing");
  const now = Date.now();
  const create = <T extends { id: string }>(collection: Parameters<typeof db.create>[0], data: Record<string, unknown>, id?: string) =>
    db.create<T>(collection, { isDemo: true, ...data }, { id, silent: true });

  let leadCount = 0;
  let saleCount = 0;
  let phoneSeq = 0;

  for (let dayOffset = HISTORY_DAYS; dayOffset >= 0; dayOffset--) {
    const perDay = 1 + Math.floor(random() * 4);
    for (let k = 0; k < perDay; k++) {
      const createdMs = now - dayOffset * DAY - Math.floor(random() * 10 * HOUR) - (dayOffset === 0 ? 0 : 0);
      if (createdMs > now) continue;
      const createdAt = new Date(createdMs).toISOString();
      const source = weighted(SOURCES);
      const course = pick(courses);
      const price = SAMPLE_PRICE[course.slug];
      const phone = `+21355500${String(1000 + phoneSeq++).padStart(4, "0")}`;
      const id = leadIdForPhone(phone);
      const ageDays = (now - createdMs) / DAY;

      // Recent leads may still wait for an owner.
      const unassigned = ageDays < 1.5 && random() < 0.25;
      const owner = unassigned ? null : team[(leadCount + Math.floor(random() * 2)) % team.length];

      const lead: Record<string, unknown> = {
        ...blankLead(createdAt),
        phone,
        displayName: `${pick(FIRST)} ${pick(LAST)}`,
        source,
        courseId: course.id,
        priority: random() < 0.12 ? "high" : "normal",
        estimatedValueDzd: price,
        campaign: CAMPAIGNS[source] ? pick(CAMPAIGNS[source]!) : null,
        profile: source === "website" ? { experience: pick(["لا خبرة", "أقل من سنة", "أكثر من 3 سنوات"]) } : {},
        createdAt,
        isDemo: true,
      };
      leadCount += 1;

      if (!owner) {
        await create("leads", lead, id);
        continue;
      }

      const ownerId = owner.staff.id;
      const assignedMs = createdMs + Math.floor(random() * 20 * MINUTE);
      Object.assign(lead, { originalOwnerId: ownerId, assignedTo: ownerId, assignedAt: new Date(assignedMs).toISOString() });
      await create("assignments", { leadId: id, fromId: null, toId: ownerId, byId: null, kind: "auto", reason: null, createdAt: new Date(assignedMs).toISOString() });

      // Work the lead step by step until it is decided or reaches today.
      let current = owner;
      let t = assignedMs + owner.responseMin * MINUTE * (0.4 + random() * 1.4);
      let status: LeadStatus = "new";
      const contributors = new Set<string>();
      let steps = 0;
      let decided = false;
      const transfersAllowed = random() < 0.14;

      while (!decided && steps < 7) {
        steps += 1;
        const dueMs = t;
        const late = random() > current.discipline;
        const doneMs = late ? dueMs + (2 + random() * 40) * HOUR : dueMs + random() * 40 * MINUTE;

        if (doneMs > now) {
          // Not done yet: a pending follow-up (overdue if its time already passed).
          await create("followups", {
            leadId: id, assignedTo: current.staff.id, dueAt: new Date(Math.max(dueMs, createdMs + 5 * MINUTE)).toISOString(),
            channel: pick<Channel>(["call", "call", "whatsapp"]), note: steps === 1 ? "First call" : null, status: "pending",
            completedAt: null, completedBy: null, outcome: null, onTime: null, wasOverdue: false, createdBy: current.staff.id,
          });
          break;
        }

        const reached = random() < 0.68;
        const outcome: Outcome = reached ? (random() < 0.3 ? "message_sent" : "reached") : pick<Outcome>(["no_answer", "no_answer", "busy", "switched_off"]);
        const channel: Channel = outcome === "message_sent" ? "whatsapp" : "call";
        const at = new Date(doneMs).toISOString();
        const followupId = steps === 1 ? null : `f-${id.slice(1, 12)}-${steps}`;
        if (followupId) {
          await create("followups", {
            leadId: id, assignedTo: current.staff.id, dueAt: new Date(dueMs).toISOString(), channel, note: null, status: "done",
            completedAt: at, completedBy: current.staff.id, outcome, onTime: !late, wasOverdue: late, createdBy: current.staff.id,
          }, followupId);
        }
        await create("interactions", { leadId: id, staffId: current.staff.id, channel, outcome, note: reached && random() < 0.4 ? pick(NOTES) : null, followupId, at });
        contributors.add(current.staff.id);
        if (!lead.firstAttemptAt) lead.firstAttemptAt = at;
        if (reached) {
          lead.lastContactAt = at;
          if (!lead.firstContactAt) lead.firstContactAt = at;
        }
        lead.lastActivityAt = at;
        if (status === "new") status = "contacted";

        if (reached) {
          const roll = random();
          if (status === "contacted" && roll < 0.62) {
            status = "interested";
            lead.qualifiedAt = at;
            lead.qualifiedBy = current.staff.id;
          } else if (status === "interested" || status === "follow_up") {
            if (roll < current.close) status = "registration_pending";
            else if (roll < current.close + 0.22) status = "lost";
            else status = "follow_up";
          } else if (status === "registration_pending") {
            status = roll < 0.75 ? "converted" : "lost";
          } else if (roll < 0.18) {
            status = "lost";
          }
        } else if (steps >= 4 && random() < 0.45) {
          status = "lost";
          lead.lostReason = "no_response";
        }

        // Sometimes a manager hands the lead to a stronger closer.
        if (transfersAllowed && steps === 2 && status !== "lost" && status !== "converted") {
          const next = team.filter((p) => p !== current).sort((a, b) => b.close - a.close)[0];
          const moveAt = new Date(doneMs + 30 * MINUTE).toISOString();
          await create("assignments", { leadId: id, fromId: current.staff.id, toId: next.staff.id, byId: manager.id, kind: "transfer", reason: "Second opinion from a stronger closer", createdAt: moveAt });
          current = next;
          Object.assign(lead, { assignedTo: next.staff.id, assignedAt: moveAt });
        }

        if (status === "converted") {
          decided = true;
          const regDay = dayKey(new Date(doneMs));
          const paidFull = random() < 0.6;
          const paid = paidFull ? price : random() < 0.8 ? Math.round(price * 0.5) : 0;
          const verified = doneMs < now - 3 * DAY ? random() < 0.85 : false;
          const saleId = `s-${id.slice(1, 16)}`;
          contributors.add(current.staff.id);
          await create("sales", {
            leadId: id, courseId: course.id, studentName: lead.displayName, phone, registrationDate: regDay, sessionLabel: null,
            amountDzd: price, paidDzd: paid, paymentStatus: paid >= price ? "paid" : paid > 0 ? "partial" : "unpaid", status: "active",
            originalOwnerId: ownerId, ownerAtClose: current.staff.id, contributors: [...contributors], closerId: current.staff.id,
            commissionDzd: 0, verified, verifiedBy: verified ? manager.id : null, verifiedAt: verified ? new Date(doneMs + DAY).toISOString() : null,
            cancelledAt: null, cancelledBy: null, cancelReason: null, createdBy: current.staff.id, notes: null, createdAt: at,
          }, saleId);
          if (paid > 0) {
            await create("payments", {
              saleId, leadId: id, kind: "payment", amountDzd: paid, method: pick<PaymentMethod>(["cash", "cash", "ccp", "baridimob"]),
              paidOn: regDay, recordedBy: paidFull ? current.staff.id : accountant.id, note: null, createdAt: at,
            });
          }
          Object.assign(lead, { convertedAt: at, qualifiedAt: lead.qualifiedAt ?? at, qualifiedBy: lead.qualifiedBy ?? current.staff.id });
          saleCount += 1;
        } else if (status === "lost") {
          decided = true;
          const reason = (lead.lostReason as LostReason | null) ?? weighted(LOST_MIX);
          Object.assign(lead, { lostReason: reason, lostNote: reason === "other" ? "Moved abroad" : null, lostAt: at, lostBy: current.staff.id });
        } else {
          // Next follow-up one to three days later.
          t = doneMs + (1 + Math.floor(random() * 3)) * DAY - random() * 4 * HOUR;
        }
      }

      if (!QUALIFIED_STATUSES.includes(status) && status !== "lost") {
        lead.qualifiedAt = lead.qualifiedAt ?? null;
      }
      lead.status = status;
      lead.contributors = [...contributors];
      await create("leads", lead, id);
    }
  }

  // Keep each lead's "next follow-up" in step with its pending follow-ups.
  const pending = await db.list<{ leadId: string; dueAt: string }>("followups", { where: { status: "pending", isDemo: true } });
  const earliest = new Map<string, string>();
  for (const f of pending) if (!earliest.has(f.leadId) || f.dueAt < earliest.get(f.leadId)!) earliest.set(f.leadId, f.dueAt);
  for (const [leadId, dueAt] of earliest) await db.update("leads", leadId, { nextFollowUpAt: dueAt }, { silent: true });

  return { leads: leadCount, sales: saleCount, staff: team.length + 2 };
}

export async function clearDemoData(): Promise<number> {
  const store = getStore();
  let removed = 0;
  for (const collection of COLLECTIONS) {
    if (collection === "staff" || collection === "settings" || collection === "integration") continue;
    const rows = await store.list<{ id: string }>(collection, { where: { isDemo: true } });
    for (const row of rows) {
      await db.remove(collection, row, { silent: true });
      removed += 1;
    }
  }
  for (const staff of await db.list<Staff>("staff")) {
    if (!staff.email.endsWith(DEMO_DOMAIN)) continue;
    await store.auth.removeUser(staff.id).catch(() => {});
    await db.remove("staff", staff, { silent: true });
    removed += 1;
  }
  return removed;
}
