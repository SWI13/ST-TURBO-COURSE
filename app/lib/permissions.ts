import type { Role } from "./constants";

/**
 * Single source of truth for permissions.
 * The server enforces these on every request; the UI only uses them to hide
 * controls the current user could not use anyway.
 */
export const CAPABILITIES = [
  "leads.view", // work on leads at all (accountants do not)
  "leads.view_all", // every lead, not only one's own
  "leads.create",
  "leads.assign", // assign, transfer, unassign
  "leads.reactivate", // bring a lost lead back
  "leads.delete",
  "sales.view_all", // every registration, not only those one closed or owned
  "sales.verify", // verify and correct attribution, cancel registrations
  "payments.manage", // record payments and refunds after registration
  "finance.view", // revenue, amounts and outstanding balances of the whole team
  "reports.view", // management dashboard, analytics, lost sales
  "team.view", // the team's detailed statistics
  "team.manage", // employees, roles, permissions, targets
  "catalog.manage", // courses
  "activity.view_all",
  "scoring.manage",
  "settings.manage",
  "integrations.manage",
  "demo.tools",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

const MATRIX: Record<Role, readonly Capability[]> = {
  owner: CAPABILITIES,
  manager: [
    "leads.view",
    "leads.view_all",
    "leads.create",
    "leads.assign",
    "leads.reactivate",
    "sales.view_all",
    "sales.verify",
    "finance.view",
    "reports.view",
    "team.view",
    "catalog.manage",
    "activity.view_all",
  ],
  // Sales employees work on the leads given to them.
  sales: ["leads.view", "leads.create"],
  accountant: ["sales.view_all", "payments.manage", "finance.view"],
};

/** Permissions the owner may add to one employee on top of their role. */
export const GRANTABLE: Capability[] = [
  "leads.view_all",
  "leads.assign",
  "leads.reactivate",
  "sales.view_all",
  "sales.verify",
  "payments.manage",
  "finance.view",
  "reports.view",
  "team.view",
];

export interface Principal {
  role: Role;
  extraCaps?: readonly string[] | null;
}

export function can(user: Principal | null | undefined, capability: Capability): boolean {
  if (!user) return false;
  if (MATRIX[user.role]?.includes(capability)) return true;
  return GRANTABLE.includes(capability) && !!user.extraCaps?.includes(capability);
}

export function capabilitiesOf(user: Principal): Capability[] {
  return CAPABILITIES.filter((c) => can(user, c));
}

export const roleCapabilities = (role: Role): readonly Capability[] => MATRIX[role];

/** Record-level rule: may this user work on a lead assigned to `assignedTo`? */
export function canAccessLead(user: Principal & { id: string }, assignedTo: string | null | undefined): boolean {
  if (!can(user, "leads.view")) return false;
  return can(user, "leads.view_all") || (!!assignedTo && assignedTo === user.id);
}
