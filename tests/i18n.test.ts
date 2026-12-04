import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { crmAr } from "~/i18n/locales/crm.ar";
import { crmEn } from "~/i18n/locales/crm.en";
import { crmFr } from "~/i18n/locales/crm.fr";
import {
  ACTIVITY_ACTIONS,
  ASSIGNMENT_KINDS,
  CHANNELS,
  COURSE_STATUSES,
  LEAD_SOURCES,
  LEAD_STATUSES,
  LOST_REASONS,
  OUTCOMES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PRIORITIES,
  ROLES,
} from "~/lib/constants";
import { CAPABILITIES } from "~/lib/permissions";
import { ACHIEVEMENTS } from "~/lib/stats";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(path, value);
    else for (const [k, v] of flatten(value, path)) out.set(k, v);
  }
  return out;
}

const en = flatten({ crm: crmEn as unknown as Tree });
const fr = flatten({ crm: crmFr as unknown as Tree });
const ar = flatten({ crm: crmAr as unknown as Tree });

/** Every literal "crm.…" key written in the application code. */
function keysUsedInCode(): string[] {
  const keys = new Set<string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (name !== "locales") walk(path);
      } else if (/\.tsx?$/.test(name)) {
        for (const m of readFileSync(path, "utf8").matchAll(/["'`](crm\.[a-zA-Z0-9_.]+[a-zA-Z0-9_])["'`]/g)) keys.add(m[1]);
      }
    }
  };
  walk(join(__dirname, "..", "app"));
  return [...keys].sort();
}

/** Keys built from a list of values at runtime (`crm.status.${status}`…). */
const dynamicKeys = [
  ...LEAD_STATUSES.map((s) => `crm.status.${s}`),
  ...LEAD_STATUSES.filter((s) => s !== "converted" && s !== "lost").map((s) => `crm.statusHelp.${s}`),
  ...LEAD_SOURCES.map((s) => `crm.source.${s}`),
  ...LOST_REASONS.map((s) => `crm.lost.${s}`),
  ...CHANNELS.map((s) => `crm.channel.${s}`),
  ...OUTCOMES.map((s) => `crm.outcome.${s}`),
  ...PAYMENT_STATUSES.map((s) => `crm.payment.${s}`),
  ...PAYMENT_METHODS.map((s) => `crm.method.${s}`),
  ...PRIORITIES.map((s) => `crm.priority.${s}`),
  ...ROLES.flatMap((s) => [`crm.role.${s}`, `crm.roleHint.${s}`]),
  ...ASSIGNMENT_KINDS.map((s) => `crm.assignKind.${s}`),
  ...ACTIVITY_ACTIONS.map((s) => `crm.activity.action.${s}`),
  ...COURSE_STATUSES.map((s) => `crm.courses.status.${s}`),
  ...CAPABILITIES.map((s) => `crm.cap.${s}`),
  ...ACHIEVEMENTS.map((s) => `crm.achievement.${s}`),
  ...["day", "week", "month", "all"].map((s) => `crm.performance.period.${s}`),
  ...["day", "week", "month"].map((s) => `crm.overview.bucket.${s}`),
  ...["overdue", "today", "upcoming", "done"].flatMap((s) => [`crm.followups.tab.${s}`, `crm.followups.empty.${s}`]),
  ...["all", "open", "unassigned", "no_next_step", "overdue", "neglected", "stale", "unread"].map((s) => `crm.leads.view.${s}`),
  ...["today", "7d", "30d", "90d", "month", "year", "custom"].map((s) => `crm.filters.range.${s}`),
  ...["overview", "leads", "followups", "sales"].map((s) => `crm.navShort.${s}`),
  ...["wolf", "lion", "eagle", "fox", "cub"].flatMap((s) => [`crm.tier.name.${s}`, `crm.tier.hint.${s}`]),
  ...["overview", "leads", "followups", "sales", "performance", "analytics", "lost", "courses", "team", "activity", "integrations", "settings", "groupWork", "groupAdmin"].map((s) => `crm.nav.${s}`),
];

describe("translations", () => {
  it("defines every key the code uses, in English", () => {
    const isPrefix = (k: string) => [...en.keys()].some((key) => key.startsWith(`${k}.`));
    const missing = [...keysUsedInCode(), ...dynamicKeys].filter((k) => !en.has(k) && !isPrefix(k));
    expect(missing).toEqual([]);
  });

  it.each([
    ["fr", fr],
    ["ar", ar],
  ])("has the same keys in %s as in English", (_, dict) => {
    expect([...en.keys()].filter((k) => !dict.has(k))).toEqual([]);
    expect([...dict.keys()].filter((k) => !en.has(k))).toEqual([]);
  });

  it.each([
    ["fr", fr],
    ["ar", ar],
  ])("keeps the same {placeholders} in %s", (_, dict) => {
    const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
    const wrong = [...en].filter(([k, v]) => dict.has(k) && names(v) !== names(dict.get(k)!)).map(([k]) => k);
    expect(wrong).toEqual([]);
  });
});
