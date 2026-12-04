import { createHmac, timingSafeEqual } from "node:crypto";
import { DEFAULT_SCORING } from "~/lib/constants";
import { can, type Capability } from "~/lib/permissions";
import type { Course, SessionUser, Settings, Staff } from "~/lib/types";
import { db } from "./db.server";
import { KEY_PREFIX, redis, redisConfigured } from "./redis.server";
import { env } from "./env.server";
import { forbidden, HttpError, unauthorized } from "./errors";
import { ConflictError, getStore } from "./store/index.server";

/**
 * Sessions are an HMAC-signed, httpOnly cookie holding only the user id and an
 * expiry. Role and active status are re-read from the database on every request,
 * so deactivating an employee takes effect immediately.
 */

const COOKIE = "crm_session";
// 30 days, so the phone app does not ask for the password every week. A deactivated
// employee still loses access at once: the account is re-checked on every request.
const MAX_AGE = 60 * 60 * 24 * 30;

const sign = (value: string) => createHmac("sha256", env.sessionSecret).update(value).digest("base64url");

function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export const readCookie = (request: Request, name: string) =>
  parseCookies(request.headers.get("cookie"))[name] ?? null;

export function sessionCookie(userId: string | null): string {
  const secure = env.isProd ? "; Secure" : "";
  if (!userId) return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, exp: Math.floor(Date.now() / 1000) + MAX_AGE }),
  ).toString("base64url");
  return `${COOKIE}=${payload}.${sign(payload)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${secure}`;
}

function readSessionUserId(request: Request): string | null {
  const raw = readCookie(request, COOKIE);
  if (!raw) return null;
  const [payload, signature] = raw.split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const { uid, exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof uid !== "string" || typeof exp !== "number" || exp * 1000 < Date.now()) return null;
    return uid;
  } catch {
    return null;
  }
}

export async function getUser(request: Request): Promise<SessionUser | null> {
  const uid = readSessionUserId(request);
  if (!uid) return null;
  const staff = await db.get<Staff>("staff", uid);
  if (!staff || !staff.isActive) return null;
  return toSessionUser(staff);
}

export async function requireUser(request: Request): Promise<SessionUser> {
  const user = await getUser(request);
  if (!user) throw unauthorized();
  return user;
}

export function requireCap(user: SessionUser, capability: Capability): void {
  if (!can(user, capability)) throw forbidden();
}

/** Blocks cross-site form posts: state-changing requests must come from our own pages. */
export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) {
    if (request.headers.get("x-crm-request") === "1") return;
    throw new HttpError(403, "bad_origin", "Cross-site request blocked");
  }
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (new URL(origin).host !== host) throw new HttpError(403, "bad_origin", "Cross-site request blocked");
}

// ── Throttling (login, public form) ─────────────────────────────────────────
// In memory for a single server; in Redis when several instances run (Vercel).
const attempts = new Map<string, { count: number; resetAt: number }>();
const tooMany = () => new HttpError(429, "too_many_requests", "Too many attempts. Please wait a moment and try again.");
export async function throttle(key: string, limit: number, windowMs: number): Promise<void> {
  if (redisConfigured()) {
    const client = await redis();
    const redisKey = `${KEY_PREFIX}throttle:${key}`;
    const count = await client.incr(redisKey);
    if (count === 1) await client.pExpire(redisKey, windowMs);
    if (count > limit) throw tooMany();
    return;
  }
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt < now) {
    attempts.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  entry.count += 1;
  if (entry.count > limit) throw tooMany();
}

export const clientIp = (request: Request) =>
  (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";

export function toSessionUser(staff: Staff): SessionUser {
  return {
    id: staff.id,
    name: staff.name,
    email: staff.email,
    role: staff.role,
    extraCaps: Array.isArray(staff.extraCaps) ? staff.extraCaps : [],
  };
}

// ── First-run bootstrap ─────────────────────────────────────────────────────
export const DEFAULT_SETTINGS: Omit<Settings, "id" | "createdAt" | "updatedAt"> = {
  academyName: "SM Academy",
  academyNameAr: "أكاديمية SM",
  phone: "0563 53 10 42",
  whatsappNumber: "213563531042",
  email: null,
  address: "Batna",
  crmLocale: "ar",
  soundDefault: true,
  autoAssign: "off",
  assignCursor: 0,
  autoContacted: true,
  scoring: DEFAULT_SCORING,
  commissionPercent: 0,
};

/**
 * The academy's courses as published on smacademy.online. Created once, on the
 * first start, so website signups can be linked to a course straight away.
 * Prices are left empty: the owner sets them in Courses.
 */
const STARTER_COURSES: Array<Pick<Course, "name" | "nameAr" | "slug" | "refCode" | "durationDays">> = [
  { name: "Turbo repair", nameAr: "دورة تصليح التيربو", slug: "turbo", refCode: "TRB-01", durationDays: 10 },
  { name: "Scanner & car electricity", nameAr: "سكانار وكهرباء السيارات", slug: "electricity", refCode: "ELC-01", durationDays: null },
  { name: "Detailing", nameAr: "ديتايلينغ", slug: "detailing", refCode: "DTL-01", durationDays: null },
];

let bootstrapped: Promise<void> | null = null;
/** Creates the singleton records, the starter courses and, when configured, the owner account. */
export function ensureBootstrap(): Promise<void> {
  return (bootstrapped ??= (async () => {
    const store = getStore();
    const ignoreExisting = (error: unknown) => {
      if (!(error instanceof ConflictError)) throw error; // created by a parallel request: fine
    };
    if (!(await store.get("settings", "academy"))) {
      await store.create("settings", DEFAULT_SETTINGS, "academy").catch(ignoreExisting);
      for (const course of STARTER_COURSES) {
        await store
          .create(
            "courses",
            { ...course, priceDzd: null, description: null, status: "active", isDemo: false },
            `course-${course.slug}`,
          )
          .catch(ignoreExisting);
      }
    }
    if (!(await store.get("integration", "whatsapp"))) {
      await store.create("integration", { lastWebhookOk: null, lastTestOk: null }, "whatsapp").catch(ignoreExisting);
    }
    const { email, password, name } = env.bootstrapAdmin;
    if (email && password.length >= 10 && (await store.list("staff", { limit: 1 })).length === 0) {
      try {
        await createStaffAccount({ email, password, name, role: "owner" });
        console.info(`[bootstrap] Created the owner account for ${email}.`);
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;
        // The login survived (e.g. the database was recreated): attach it again with the configured password.
        const id = await store.auth.findUserIdByEmail(email);
        if (!id) throw error;
        await store.auth.setPassword(id, password);
        await store.auth.setActive(id, true);
        await db.create<Staff>("staff", { ...newStaffFields(name, email, "owner") }, { id });
        console.info(`[bootstrap] Re-attached the existing owner login for ${email}.`);
      }
    }
  })().catch((error) => {
    bootstrapped = null;
    throw error;
  }));
}

function newStaffFields(name: string, email: string, role: Staff["role"]) {
  return {
    name: name.trim(),
    email,
    role,
    isActive: true,
    lastLoginAt: null,
    extraCaps: [],
    inRotation: role === "sales",
    targetSales: 0,
    targetRevenueDzd: 0,
  };
}

export async function createStaffAccount(input: {
  email: string;
  password: string;
  name: string;
  role: Staff["role"];
}): Promise<Staff> {
  const email = input.email.trim().toLowerCase();
  const id = await getStore().auth.createUser(email, input.password, input.name);
  return db.create<Staff>("staff", newStaffFields(input.name, email, input.role), { id });
}

export async function getSettings(): Promise<Settings> {
  await ensureBootstrap();
  const settings = await db.get<Settings>("settings", "academy");
  const merged = { ...DEFAULT_SETTINGS, ...(settings ?? {}) } as Settings;
  // Rules added in a later version get their default value.
  merged.scoring = { ...DEFAULT_SCORING, ...(settings?.scoring ?? {}) };
  return merged;
}
