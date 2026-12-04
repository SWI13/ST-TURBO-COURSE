import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  // The public website is static HTML in /public (index.html, turbo.html…).
  // "/" serves its home page in every environment.
  index("routes/home.ts"),

  // ── Server endpoints ──────────────────────────────────────────────────────
  route("api/rpc/:name", "routes/api/rpc.ts"),
  route("api/session", "routes/api/session.ts"),
  route("api/events", "routes/api/events.ts"),
  route("api/changes", "routes/api/changes.ts"),
  route("api/whatsapp/webhook", "routes/api/whatsapp-webhook.ts"),
  route("api/public/lead", "routes/api/public-lead.ts"),
  route("api/export/:report", "routes/api/export.ts"),
  route("api/health", "routes/api/health.ts"),

  // ── Staff dashboard (CRM) ─────────────────────────────────────────────────
  route("admin/sign-in", "routes/crm/sign-in.tsx"),
  route("admin", "routes/crm/layout.tsx", [
    index("routes/crm/overview.tsx"),
    route("leads", "routes/crm/leads.tsx"),
    route("follow-ups", "routes/crm/follow-ups.tsx"),
    route("sales", "routes/crm/sales.tsx"),
    route("performance", "routes/crm/performance.tsx"),
    route("lost", "routes/crm/lost.tsx"),
    route("analytics", "routes/crm/analytics.tsx"),
    route("courses", "routes/crm/courses.tsx"),
    route("team", "routes/crm/team.tsx"),
    route("activity", "routes/crm/activity.tsx"),
    route("integrations", "routes/crm/integrations.tsx"),
    route("settings", "routes/crm/settings.tsx"),
    route("*", "routes/crm/not-found.tsx"),
  ]),
] satisfies RouteConfig;
