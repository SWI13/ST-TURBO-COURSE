#!/usr/bin/env node
/**
 * End-to-end acceptance tests.
 *
 * Starts an isolated copy of the app (temporary datastore, throw-away secrets,
 * its own port), then drives it over HTTP exactly like Meta, the website and the
 * staff dashboard do. Nothing touches your real data or your .env file.
 *
 *   npm run test:acceptance        (local demo datastore)
 *   node scripts/acceptance.mjs --appwrite   (same checks against YOUR Appwrite project)
 *
 * The Appwrite run reads APPWRITE_ENDPOINT / APPWRITE_PROJECT_ID / APPWRITE_API_KEY
 * from .env, works in a separate throw-away database and deletes it (and the test
 * users) afterwards. Your real database is never touched.
 */
import { spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.ACCEPTANCE_PORT ?? 5199);
const BASE = `http://localhost:${PORT}`;
const dataDir = mkdtempSync(path.join(tmpdir(), "crm-acceptance-"));
const secret = (bytes = 18) => randomBytes(bytes).toString("base64url");

// ── Optional: run against a real Appwrite project ───────────────────────────
const USE_APPWRITE = process.argv.includes("--appwrite");
let appwriteEnv = { APPWRITE_ENDPOINT: "", APPWRITE_PROJECT_ID: "", APPWRITE_API_KEY: "", APPWRITE_DATABASE_ID: "" };
if (USE_APPWRITE) {
  if (existsSync(path.join(root, ".env"))) process.loadEnvFile?.(path.join(root, ".env"));
  const { APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY } = process.env;
  if (!APPWRITE_ENDPOINT || !APPWRITE_PROJECT_ID || !APPWRITE_API_KEY) {
    console.error("Set APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID and APPWRITE_API_KEY in .env first.");
    process.exit(1);
  }
  appwriteEnv = {
    APPWRITE_ENDPOINT,
    APPWRITE_PROJECT_ID,
    APPWRITE_API_KEY,
    APPWRITE_DATABASE_ID: `crm_selftest_${randomBytes(4).toString("hex")}`,
  };
  console.log(`Running against Appwrite at ${APPWRITE_ENDPOINT} — temporary database "${appwriteEnv.APPWRITE_DATABASE_ID}"`);
}

/** Removes what an Appwrite run created: the temporary database and the test logins. */
async function cleanupAppwrite({ dropDatabase }) {
  const { Client, Query, TablesDB, Users } = await import("node-appwrite");
  const client = new Client().setEndpoint(appwriteEnv.APPWRITE_ENDPOINT).setProject(appwriteEnv.APPWRITE_PROJECT_ID).setKey(appwriteEnv.APPWRITE_API_KEY);
  const users = new Users(client);
  const found = await users.list({ queries: [Query.limit(100)], search: "acceptance.test" }).catch(() => ({ users: [] }));
  for (const user of found.users) {
    if (user.email?.endsWith("@acceptance.test")) await users.delete({ userId: user.$id }).catch(() => {});
  }
  if (dropDatabase) await new TablesDB(client).delete({ databaseId: appwriteEnv.APPWRITE_DATABASE_ID }).catch(() => {});
}
if (USE_APPWRITE) await cleanupAppwrite({ dropDatabase: false }); // leftovers of an interrupted run

const cfg = {
  adminEmail: "admin@acceptance.test",
  adminPassword: secret(),
  managerPassword: secret(),
  agentPassword: secret(),
  verifyToken: secret(),
  appSecret: secret(24),
  phoneNumberId: "TEST_PNID_1",
};

const server = spawn(process.execPath, [path.join(root, "node_modules/@react-router/dev/bin.js"), "dev", "--port", String(PORT), "--strictPort"], {
  cwd: root,
  env: {
    ...process.env,
    DATA_DIR: dataDir,
    ADMIN_USERNAME: "", // a local .env must not replace the test owner
    ADMIN_EMAIL: cfg.adminEmail,
    ADMIN_PASSWORD: cfg.adminPassword,
    ADMIN_NAME: "Acceptance Admin",
    WHATSAPP_VERIFY_TOKEN: cfg.verifyToken,
    WHATSAPP_APP_SECRET: cfg.appSecret,
    WHATSAPP_PHONE_NUMBER_ID: cfg.phoneNumberId,
    WHATSAPP_ACCESS_TOKEN: "",
    WHATSAPP_BUSINESS_ACCOUNT_ID: "",
    ...appwriteEnv,
    DEMO_TOOLS: "true",
    SESSION_SECRET: secret(40),
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "  ✓" : "  ✗ FAIL"}  ${name}${!ok && detail ? `\n        ${String(detail).slice(0, 400)}` : ""}`);
}
const section = (title) => console.log(`\n${title}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer() {
  // With Appwrite the first health call also creates the tables, which can take a few minutes.
  for (let i = 0; i < (USE_APPWRITE ? 600 : 90); i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(1000);
  }
  throw new Error(`Server did not start:\n${serverLog.slice(-1500)}`);
}

// ── HTTP helpers ────────────────────────────────────────────────────────────
async function login(email, password) {
  const res = await fetch(`${BASE}/api/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: JSON.stringify({ email, password }),
  });
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  return { status: res.status, cookie, body: await res.json().catch(() => null) };
}
async function rpc(cookie, name, input = {}, headers = {}) {
  const res = await fetch(`${BASE}/api/rpc/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE, ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: JSON.stringify(input),
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok && body?.ok, data: body?.data, code: body?.code };
}
const snapshot = async (cookie) => (await rpc(cookie, "snapshot")).data;

let counter = 0;
const wamid = () => `wamid.ACCEPT${Date.now()}${++counter}`;
const sign = (raw) => `sha256=${createHmac("sha256", cfg.appSecret).update(raw).digest("hex")}`;

function inbound({ from, name, text, id = wamid(), referral, userId, username, pnid = cfg.phoneNumberId }) {
  const contact = {};
  if (name || username) contact.profile = { ...(name ? { name } : {}), ...(username ? { username } : {}) };
  if (from) contact.wa_id = from;
  if (userId) contact.user_id = userId;
  const message = { id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } };
  if (from) message.from = from;
  if (userId) message.from_user_id = userId;
  if (referral) message.referral = referral;
  return {
    object: "whatsapp_business_account",
    entry: [{ id: "WABA", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "213770000000", phone_number_id: pnid }, contacts: [contact], messages: [message] } }] }],
  };
}
const echo = (to, text) => ({
  object: "whatsapp_business_account",
  entry: [{ id: "WABA", changes: [{ field: "smb_message_echoes", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "213770000000", phone_number_id: cfg.phoneNumberId }, message_echoes: [{ from: "213770000000", to, id: wamid(), timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }] } }] }],
});
async function webhook(payload, { signature, raw } = {}) {
  const body = raw ?? JSON.stringify(payload);
  const res = await fetch(`${BASE}/api/whatsapp/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(signature === null ? {} : { "X-Hub-Signature-256": signature ?? sign(body) }) },
    body,
  });
  return { status: res.status, text: await res.text() };
}
const leadByPhone = (snap, phone) => snap.leads.find((l) => l.phone === phone);

/** Opens the live feed and collects events until closed. */
function openStream(cookie) {
  const controller = new AbortController();
  const events = [];
  const ready = (async () => {
    const res = await fetch(`${BASE}/api/events`, { headers: { Cookie: cookie }, signal: controller.signal });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let index;
          while ((index = buffer.indexOf("\n\n")) !== -1) {
            const chunk = buffer.slice(0, index);
            buffer = buffer.slice(index + 2);
            const data = chunk.split("\n").find((line) => line.startsWith("data: "));
            if (data && data.length > 8) events.push(JSON.parse(data.slice(6)));
          }
        }
      } catch {
        /* aborted */
      }
    })();
    return res.status;
  })();
  const waitFor = async (predicate, timeout = 5000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const found = events.find(predicate);
      if (found) return { event: found, ms: Date.now() - start };
      await sleep(40);
    }
    return null;
  };
  return { ready, events, waitFor, close: () => controller.abort() };
}

// ── Tests ───────────────────────────────────────────────────────────────────
const inHours = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
const today = () => new Date().toISOString().slice(0, 10);

async function run() {
  await waitForServer();

  section("1 · Authentication");
  const bad = await login(cfg.adminEmail, "wrong-password-123");
  check("Wrong password is refused", bad.status === 401);
  const owner = await login(cfg.adminEmail, cfg.adminPassword);
  check("Owner can sign in", owner.status === 200 && owner.body?.data?.user?.role === "owner", JSON.stringify(owner.body));
  const noSession = await fetch(`${BASE}/admin`, { redirect: "manual" });
  check("Dashboard redirects visitors without a session to sign-in", noSession.status === 302 && (noSession.headers.get("location") ?? "").includes("/admin/sign-in"));
  check("API refuses calls without a session", (await rpc(null, "snapshot")).status === 401);
  check("API refuses cross-site requests", (await rpc(owner.cookie, "snapshot", {}, { Origin: "https://evil.example" })).status === 403);
  check("Forged session cookie is rejected", (await rpc("crm_session=eyJ1aWQiOiJ4IiwiZXhwIjo5OTk5OTk5OTk5fQ.forged", "snapshot")).status === 401);

  section("2 · Team and roles");
  const mk = (name, username, role, extra = {}) =>
    rpc(owner.cookie, "team.create", { name, username, password: cfg.agentPassword, role, ...extra });
  const manager = await rpc(owner.cookie, "team.create", { name: "Meriem Manager", username: "meriem", password: cfg.managerPassword, role: "manager" });
  const amel = await mk("Amel Sales", "amel", "sales");
  const yacine = await mk("Yacine Sales", "yacine", "sales");
  const accountant = await mk("Karim Accounts", "karim", "accountant");
  check("Owner creates employees for every role", manager.ok && amel.ok && yacine.ok && accountant.ok, JSON.stringify([manager.code, amel.code, yacine.code, accountant.code]));
  check("A username can only be used once", (await mk("Dup", "amel", "sales")).status === 409);
  check("Weak passwords are refused", (await rpc(owner.cookie, "team.create", { name: "Weak", username: "weak", password: "short", role: "sales" })).status === 400);
  const mgr = await login("meriem", cfg.managerPassword);
  const sA = await login("amel", cfg.agentPassword);
  const sY = await login("yacine", cfg.agentPassword);
  const acc = await login("karim", cfg.agentPassword);
  check("Employees sign in with their username", [mgr, sA, sY, acc].every((r) => r.status === 200));
  check("A manager cannot manage the team", (await rpc(mgr.cookie, "team.create", { name: "X", username: "xx", password: cfg.agentPassword, role: "owner" })).status === 403);
  check("A sales employee cannot change settings", (await rpc(sA.cookie, "settings.update", { autoAssign: "off" })).status === 403);
  check("An accountant cannot work on leads", (await rpc(acc.cookie, "leads.create", { phone: "0550 00 00 01" })).status === 403);
  check("The last owner cannot remove their own owner role", (await rpc(owner.cookie, "team.update", { id: owner.body.data.user.id, role: "sales" })).status === 409);

  const courses = (await snapshot(owner.cookie)).courses;
  const turbo = courses.find((c) => c.slug === "turbo");
  check("The three academy courses exist on first start", ["turbo", "electricity", "detailing"].every((s) => courses.some((c) => c.slug === s)));
  await rpc(owner.cookie, "courses.update", { id: turbo.id, patch: { priceDzd: 60000 } });

  section("3 · Leads: round-robin, duplicates, website form");
  check("Owner turns on round-robin", (await rpc(owner.cookie, "settings.update", { autoAssign: "round_robin" })).ok);
  const r1 = await rpc(mgr.cookie, "leads.create", { phone: "0550 11 11 11", name: "Rotation One", courseId: turbo.id });
  const r2 = await rpc(mgr.cookie, "leads.create", { phone: "0550 22 22 22", name: "Rotation Two", courseId: turbo.id });
  check("Round-robin gives consecutive leads to different sales employees", r1.ok && r2.ok && r1.data.assignedTo && r2.data.assignedTo && r1.data.assignedTo !== r2.data.assignedTo, JSON.stringify([r1.code, r2.code]));
  const dup = await rpc(sY.cookie, "leads.create", { phone: "+213 550 11 11 11", name: "Same person" });
  check("The same phone in another format is detected as a duplicate", dup.status === 409 && dup.code === "lead_exists");
  const check1 = await rpc(sY.cookie, "leads.checkPhone", { phone: "0550111111" });
  check("The duplicate check names the owner without revealing another employee's lead", check1.data?.exists === true && check1.data.owner && (r1.data.assignedTo === yacine.data.id || check1.data.id === null));
  await rpc(owner.cookie, "settings.update", { autoAssign: "off" });

  const form = (body) =>
    fetch(`${BASE}/api/public/lead`, { method: "POST", headers: { "Content-Type": "application/json", Origin: BASE }, body: JSON.stringify(body) });
  const formRes = await form({ name: "Visiteur Site", phone: "0770 12 34 56", course: "turbo", utmSource: "facebook", utmCampaign: "turbo-dec", notes: "Je veux m'inscrire", experience: "2 ans" });
  let snap = await snapshot(owner.cookie);
  const formLead = snap.leads.find((l) => l.phone === "+213770123456");
  check("Website signup creates a lead linked to its course and campaign", formRes.status === 201 && formLead?.courseId === turbo.id && formLead.source === "facebook" && formLead.campaign === "turbo-dec", JSON.stringify(formLead));
  const again = await form({ name: "Visiteur Site", phone: "0770 12 34 56", course: "electricity" });
  check("Signing up again updates the same lead instead of creating a duplicate", again.status === 201 && (await snapshot(owner.cookie)).leads.filter((l) => l.phone === "+213770123456").length === 1);
  check("Repeated signups for one phone are rate-limited", (await form({ name: "Visiteur Site", phone: "0770 12 34 56" })).status === 429);
  check("Invalid phone numbers are refused", (await form({ name: "X Y", phone: "12" })).status === 400);
  const before = snap.leads.length;
  const bot = await form({ name: "Bot", phone: "0770 99 88 77", website: "http://spam.example" });
  check("Honeypot submissions are dropped silently", bot.status === 200 && (await snapshot(owner.cookie)).leads.length === before);
  check("Form posts from other sites are blocked", (await fetch(`${BASE}/api/public/lead`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: "{}" })).status === 403);

  section("4 · Assignment and transfers");
  const lead = (await rpc(sA.cookie, "leads.create", { phone: "0661 00 00 01", name: "Sofiane Student", courseId: turbo.id, estimatedValueDzd: 60000, next: { dueAt: inHours(2), channel: "call" } })).data;
  check("A sales employee keeps the lead they create, with its next step", lead?.assignedTo === amel.data.id && !!lead.nextFollowUpAt);
  check("A sales employee cannot assign leads", (await rpc(sA.cookie, "leads.assign", { ids: [lead.id], toId: yacine.data.id })).status === 403);
  check("Another sales employee cannot open the lead", (await rpc(sY.cookie, "leads.timeline", { leadId: lead.id })).status === 403);
  check("A transfer without a reason is refused", (await rpc(mgr.cookie, "leads.assign", { ids: [lead.id], toId: yacine.data.id })).status === 400);
  const moved = await rpc(mgr.cookie, "leads.assign", { ids: [lead.id], toId: yacine.data.id, reason: "Amel is on leave" });
  check("A manager transfers the lead with a reason", moved.ok && moved.data[0].assignedTo === yacine.data.id && moved.data[0].originalOwnerId === amel.data.id);
  let tl = (await rpc(sY.cookie, "leads.timeline", { leadId: lead.id })).data;
  check("The transfer is kept in the ownership history", tl?.assignments.some((a) => a.kind === "transfer" && a.reason === "Amel is on leave"));
  check("Pending follow-ups move to the new owner", tl?.followups.filter((f) => f.status === "pending").every((f) => f.assignedTo === yacine.data.id));
  const unassigned = await rpc(mgr.cookie, "leads.create", { phone: "0661 00 00 09", name: "Nobody's", assignedTo: null });
  check("A manager can leave a lead unassigned", unassigned.ok && unassigned.data.assignedTo === null);

  section("5 · Contacts and follow-ups");
  const pending = tl.followups.find((f) => f.status === "pending");
  check("An open lead cannot be left without a next step", (await rpc(sY.cookie, "followups.cancel", { id: pending.id, reason: "not needed" })).code === "next_step_required");
  const logged = await rpc(sY.cookie, "leads.logContact", { leadId: lead.id, channel: "call", outcome: "reached", note: "Interested in January", followupId: pending.id, status: "interested", next: { dueAt: inHours(26), channel: "whatsapp" } });
  check("Logging a contact completes the follow-up, sets the status and plans the next one", logged.ok && logged.data.followUp.status === "done" && logged.data.followUp.onTime === true && logged.data.lead.status === "interested" && !!logged.data.lead.nextFollowUpAt, JSON.stringify(logged.code));
  const onlyPending = (await rpc(sY.cookie, "leads.timeline", { leadId: lead.id })).data.followups.find((f) => f.status === "pending");
  const refused = await rpc(sY.cookie, "leads.logContact", { leadId: lead.id, channel: "call", outcome: "no_answer", followupId: onlyPending.id });
  const after = (await rpc(sY.cookie, "leads.timeline", { leadId: lead.id })).data;
  check("Closing the last follow-up without planning the next one is refused", refused.code === "next_step_required");
  check("…and the refused contact leaves nothing half-saved", after.followups.find((f) => f.id === onlyPending.id)?.status === "pending" && !after.interactions.some((i) => i.outcome === "no_answer"));
  check("A follow-up cannot be planned in the past", (await rpc(sY.cookie, "followups.create", { leadId: lead.id, next: { dueAt: inHours(-5), channel: "call" } })).status === 400);
  tl = (await rpc(sY.cookie, "leads.timeline", { leadId: lead.id })).data;
  check("The contact shows in the lead's history", tl.interactions.some((i) => i.outcome === "reached" && i.note === "Interested in January"));
  check("Contributors are recorded", logged.data.lead.contributors.includes(yacine.data.id));

  section("6 · Registration and attribution");
  check("The accountant cannot record a registration", (await rpc(acc.cookie, "sales.create", { leadId: lead.id, courseId: turbo.id, amountDzd: 60000 })).status === 403);
  check("A sales employee cannot credit someone else", (await rpc(sY.cookie, "sales.create", { leadId: lead.id, courseId: turbo.id, amountDzd: 60000, closerId: amel.data.id })).status === 403);
  const sold = await rpc(sY.cookie, "sales.create", { leadId: lead.id, courseId: turbo.id, amountDzd: 60000, paidDzd: 20000, method: "cash" });
  const sale = sold.data?.sale;
  check("A registration converts the lead and freezes who did what", sold.ok && sold.data.lead.status === "converted" && sale.closerId === yacine.data.id && sale.originalOwnerId === amel.data.id && sale.ownerAtClose === yacine.data.id, JSON.stringify(sold.code));
  check("A partly paid registration shows its balance", sale?.paidDzd === 20000 && sale.paymentStatus === "partial");
  check("A sales employee's registration waits for a manager", sale?.verified === false);
  check("The same student cannot be registered twice in a course", (await rpc(sY.cookie, "sales.create", { leadId: lead.id, courseId: turbo.id, amountDzd: 60000 })).code === "duplicate_sale");
  check("Amel still sees the registration she contributed to", (await snapshot(sA.cookie)).sales.some((s) => s.id === sale.id));
  check("A sales employee cannot verify", (await rpc(sY.cookie, "sales.verify", { id: sale.id })).status === 403);
  check("A manager verifies the registration", (await rpc(mgr.cookie, "sales.verify", { id: sale.id })).data?.verified === true);
  check("A correction needs a reason", (await rpc(mgr.cookie, "sales.correctAttribution", { id: sale.id, closerId: amel.data.id, reason: "" })).status === 400);
  const corrected = await rpc(mgr.cookie, "sales.correctAttribution", { id: sale.id, closerId: amel.data.id, reason: "Amel closed it by phone before her leave" });
  check("A manager corrects the closer; earlier contributors are kept", corrected.ok && corrected.data.closerId === amel.data.id && corrected.data.contributors.includes(yacine.data.id), JSON.stringify(corrected.code));
  const history = (await rpc(mgr.cookie, "sales.history", { id: sale.id })).data;
  check("The correction is kept with its reason", JSON.stringify(history ?? {}).includes("Amel closed it by phone"));
  check("A manager cannot record payments", (await rpc(mgr.cookie, "payments.create", { saleId: sale.id, amountDzd: 1000, method: "cash", paidOn: today() })).status === 403);
  check("Overpayment is refused", (await rpc(acc.cookie, "payments.create", { saleId: sale.id, amountDzd: 50000, method: "cash", paidOn: today() })).status === 400);
  const paid = await rpc(acc.cookie, "payments.create", { saleId: sale.id, amountDzd: 40000, method: "ccp", paidOn: today() });
  check("The accountant records the balance and the registration becomes paid", paid.ok && (await snapshot(acc.cookie)).sales.find((s) => s.id === sale.id)?.paymentStatus === "paid", JSON.stringify(paid.code));

  section("7 · Lost and reactivated");
  const lostLead = (await rpc(sA.cookie, "leads.create", { phone: "0661 00 00 02", name: "Lost Student", estimatedValueDzd: 45000, next: { dueAt: inHours(3), channel: "call" } })).data;
  check("Marking lost with 'other' needs an explanation", (await rpc(sA.cookie, "leads.markLost", { id: lostLead.id, reason: "other" })).status === 400);
  const lost = await rpc(sA.cookie, "leads.markLost", { id: lostLead.id, reason: "price_too_high", note: "Wants a discount" });
  check("A lead is marked lost with its reason; its follow-ups are closed", lost.ok && lost.data.status === "lost" && lost.data.lostReason === "price_too_high" && lost.data.nextFollowUpAt === null);
  check("Its estimated value is not counted as revenue", !(await snapshot(owner.cookie)).sales.some((s) => s.leadId === lostLead.id));
  check("A sales employee cannot reactivate", (await rpc(sA.cookie, "leads.reactivate", { id: lostLead.id, reason: "Called back", next: { dueAt: inHours(4) } })).status === 403);
  const back = await rpc(mgr.cookie, "leads.reactivate", { id: lostLead.id, reason: "New price for January", next: { dueAt: inHours(4), channel: "call" } });
  check("A manager reactivates it; the last loss stays on record", back.ok && back.data.status === "follow_up" && back.data.lostReason === "price_too_high" && back.data.reactivatedCount === 1, JSON.stringify(back.code));
  tl = (await rpc(mgr.cookie, "leads.timeline", { leadId: lostLead.id })).data;
  check("History keeps both the loss and the reactivation", ["lead_lost", "lead_reactivated"].every((a) => tl.activity.some((x) => x.action === a)));
  check("A lead that was lost cannot be deleted", (await rpc(owner.cookie, "leads.delete", { id: lostLead.id, reason: "cleanup" })).code === "lead_has_history");
  check("A sales employee cannot delete leads", (await rpc(sA.cookie, "leads.delete", { id: unassigned.data.id, reason: "cleanup" })).status === 403);
  check("The owner can delete a lead created by mistake", (await rpc(owner.cookie, "leads.delete", { id: unassigned.data.id, reason: "Created by mistake" })).ok);

  section("8 · Leaderboard and financial privacy");
  const boardSales = (await rpc(sY.cookie, "performance.board", { period: "month" })).data;
  const amelRow = boardSales?.rows.find((r) => r.staffId === amel.data.id);
  check("Sales employees see the team leaderboard", Array.isArray(boardSales?.rows) && !!amelRow);
  check("…without other employees' revenue", amelRow && amelRow.revenue == null && amelRow.commission == null, JSON.stringify(amelRow));
  check("Sales employees cannot rank by revenue", boardSales?.by === "points" || (await rpc(sY.cookie, "performance.board", { period: "month", by: "revenue" })).data?.by === "points");
  const boardMgr = (await rpc(mgr.cookie, "performance.board", { period: "month" })).data;
  check("Managers see revenue per employee", boardMgr?.rows.find((r) => r.staffId === amel.data.id)?.revenue === 60000);
  check("The accountant has no leaderboard of leads", (await rpc(acc.cookie, "snapshot")).data?.leads.length === 0);

  section("9 · Exports and audit trail");
  const csv = await fetch(`${BASE}/api/export/sales`, { headers: { Cookie: mgr.cookie } });
  check("Managers export registrations as CSV", csv.status === 200 && (csv.headers.get("content-type") ?? "").includes("csv"));
  check("Sales employees cannot export the lost-sales report", (await fetch(`${BASE}/api/export/lost`, { headers: { Cookie: sA.cookie } })).status === 403);
  const audit = (await rpc(owner.cookie, "activity.list", {})).data;
  const actions = new Set((audit?.items ?? audit ?? []).map((a) => a.action));
  check("Every important change is in the audit log", ["lead_transferred", "sale_created", "sale_verified", "sale_attribution_corrected", "lead_lost", "lead_reactivated"].filter((a) => !actions.has(a)).length === 0, [...actions].join(","));

  section("10 · WhatsApp webhook");
  const challenge = await fetch(`${BASE}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${cfg.verifyToken}&hub.challenge=42`);
  check("Meta's verification handshake succeeds", challenge.status === 200 && (await challenge.text()) === "42");
  check("Unsigned webhooks are refused", (await webhook(inbound({ from: "213555000111", text: "salam" }), { signature: null })).status === 401);
  const ownerStream = openStream(owner.cookie);
  await ownerStream.ready;
  const hook = await webhook(inbound({ from: "213555000111", name: "Walid WA", text: "Bonjour, je veux la formation turbo" }));
  check("A signed WhatsApp message is accepted", hook.status === 200);
  const live = await ownerStream.waitFor((e) => JSON.stringify(e).includes("leads"));
  check("The dashboard is told live", !!live, JSON.stringify(ownerStream.events.slice(-3)));
  snap = await snapshot(owner.cookie);
  check("The message creates a WhatsApp lead", snap.leads.find((l) => l.phone === "+213555000111")?.source === "whatsapp");
  ownerStream.close();

  section("11 · Screens");
  const routes = ["", "/leads", "/follow-ups", "/sales", "/performance", "/lost", "/analytics", "/courses", "/team", "/activity", "/integrations", "/settings"];
  const statuses = await Promise.all(routes.map((r) => fetch(`${BASE}/admin${r}`, { headers: { Cookie: owner.cookie } }).then((res) => res.status)));
  check(`All ${routes.length} dashboard screens render for the owner`, statuses.every((s) => s === 200), statuses.join(","));
  const home = await fetch(`${BASE}/`);
  check("The public website still serves its home page", home.status === 200 && (await home.text()).includes("<html"));

  section("Demo data");
  const loaded = await rpc(owner.cookie, "demo.load");
  snap = await snapshot(owner.cookie);
  check("Sample data loads and every sample record is flagged", loaded.ok && snap.leads.some((l) => l.isDemo), JSON.stringify(loaded.code));
  const realLeads = snap.leads.filter((l) => !l.isDemo).length;
  const realSales = snap.sales.filter((s) => !s.isDemo).length;
  await rpc(owner.cookie, "demo.clear");
  snap = await snapshot(owner.cookie);
  check("Removing sample data leaves real records untouched", snap.leads.every((l) => !l.isDemo) && snap.leads.length === realLeads && snap.sales.length === realSales);
}

let failed = false;
try {
  await run();
} catch (error) {
  failed = true;
  console.error("\nAcceptance run crashed:", error);
  console.error(serverLog.slice(-1200));
} finally {
  server.kill();
  await sleep(500);
  if (USE_APPWRITE) {
    await cleanupAppwrite({ dropDatabase: true }).catch((error) => console.error("Appwrite cleanup failed:", error?.message ?? error));
    console.log(`Removed temporary database "${appwriteEnv.APPWRITE_DATABASE_ID}" and the test users.`);
  }
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* temp dir is cleaned by the OS */
  }
}
const passed = results.filter((r) => r.ok).length;
if (passed !== results.length) {
  const errors = serverLog.split("\n").filter((line) => /\[(server|webhook|activity|bootstrap)\]|Error|error:/.test(line));
  if (errors.length) console.log(`\nServer log (errors):\n${[...new Set(errors)].slice(-25).join("\n").slice(0, 4000)}`);
}
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(failed || passed !== results.length ? 1 : 0);
