/** Domain enums shared by the server and the CRM. */

// ── Sales pipeline ───────────────────────────────────────────────────────────
// New → Contacted → Interested → Follow-up → Registration pending → Converted / Lost
export const LEAD_STATUSES = [
  "new",
  "contacted",
  "interested",
  "follow_up",
  "registration_pending",
  "converted",
  "lost",
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/** Statuses of a lead that is still being worked on. */
export const OPEN_STATUSES: LeadStatus[] = ["new", "contacted", "interested", "follow_up", "registration_pending"];
/** Statuses an employee may set by hand. Converted comes from a registration, Lost from "Mark as lost". */
export const MANUAL_STATUSES: LeadStatus[] = ["new", "contacted", "interested", "follow_up", "registration_pending"];
/** A lead counts as qualified once it reached Interested (or anything after it). */
export const QUALIFIED_STATUSES: LeadStatus[] = ["interested", "follow_up", "registration_pending", "converted"];
export const isOpen = (status: LeadStatus) => OPEN_STATUSES.includes(status);

export const PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const LEAD_SOURCES = [
  "facebook",
  "instagram",
  "whatsapp",
  "website",
  "referral",
  "walk_in",
  "phone",
  "manual",
] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];
/** Sources an employee may pick when adding a lead by hand. */
export const MANUAL_SOURCES: LeadSource[] = ["facebook", "instagram", "whatsapp", "referral", "walk_in", "phone", "manual"];

export const LOST_REASONS = [
  "price_too_high",
  "no_response",
  "competitor",
  "schedule_unsuitable",
  "postponed",
  "not_interested",
  "poor_followup",
  "other",
] as const;
export type LostReason = (typeof LOST_REASONS)[number];

// ── Follow-ups and interactions ──────────────────────────────────────────────
export const CHANNELS = ["call", "whatsapp", "sms", "meeting", "other"] as const;
export type Channel = (typeof CHANNELS)[number];

export const OUTCOMES = [
  "reached",
  "message_sent",
  "no_answer",
  "busy",
  "switched_off",
  "wrong_number",
  "call_back_later",
] as const;
export type Outcome = (typeof OUTCOMES)[number];
/** The person was actually reached (or answered in writing). */
export const SUCCESS_OUTCOMES: Outcome[] = ["reached", "message_sent"];
export const isSuccessful = (o: Outcome | null | undefined) => !!o && SUCCESS_OUTCOMES.includes(o);

export const FOLLOWUP_STATUSES = ["pending", "done", "cancelled"] as const;
export type FollowUpStatus = (typeof FOLLOWUP_STATUSES)[number];

// ── Registrations and money ─────────────────────────────────────────────────
export const SALE_STATUSES = ["active", "cancelled"] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];

export const PAYMENT_STATUSES = ["unpaid", "partial", "paid"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_METHODS = ["cash", "ccp", "baridimob", "bank_transfer", "card", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_KINDS = ["payment", "refund"] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];

// ── Catalogue ───────────────────────────────────────────────────────────────
export const COURSE_STATUSES = ["active", "archived"] as const;
export type CourseStatus = (typeof COURSE_STATUSES)[number];

// ── People ──────────────────────────────────────────────────────────────────
export const ROLES = ["owner", "manager", "sales", "accountant"] as const;
export type Role = (typeof ROLES)[number];

export const ASSIGNMENT_KINDS = ["auto", "manual", "transfer", "unassign", "reactivation", "self"] as const;
export type AssignmentKind = (typeof ASSIGNMENT_KINDS)[number];

// ── Languages ───────────────────────────────────────────────────────────────
export const LOCALES = ["ar", "fr", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const RTL_LOCALES: Locale[] = ["ar"];
export const isLocale = (v: unknown): v is Locale => LOCALES.includes(v as Locale);
export const dirOf = (l: Locale) => (RTL_LOCALES.includes(l) ? "rtl" : "ltr");

// ── Activity log ────────────────────────────────────────────────────────────
export const ACTIVITY_ACTIONS = [
  "lead_created",
  "lead_duplicate",
  "lead_assigned",
  "lead_transferred",
  "status_changed",
  "lead_updated",
  "lead_lost",
  "lead_reactivated",
  "lead_deleted",
  "message_in",
  "message_out",
  "interaction_logged",
  "followup_scheduled",
  "followup_completed",
  "followup_rescheduled",
  "followup_cancelled",
  "sale_created",
  "sale_verified",
  "sale_attribution_corrected",
  "sale_cancelled",
  "sale_updated",
  "payment_recorded",
  "course_created",
  "course_updated",
  "staff_created",
  "staff_updated",
  "settings_updated",
  "scoring_updated",
  "integration_event",
  "webhook_error",
  "demo_data",
  "login",
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

// ── Scoring ─────────────────────────────────────────────────────────────────
/** Default points. The owner changes them in Settings → Scoring. */
export const DEFAULT_SCORING = {
  /** The employee who closed the registration. */
  conversion: 100,
  /** Each other employee who worked on the lead before it registered. */
  assist: 20,
  /** Moving a lead to Interested for the first time. */
  qualified: 10,
  /** A follow-up completed before its deadline (plus the grace period). */
  followupOnTime: 5,
  /** A follow-up completed after its deadline. */
  followupLate: 1,
  /** Subtracted for every follow-up that went past its deadline. */
  overduePenalty: 5,
  /** Extra points for the closer once a manager verified the registration. */
  verifiedBonus: 20,
  /** Minutes after the due time before a follow-up counts as overdue. */
  graceMinutes: 60,
};
export type Scoring = typeof DEFAULT_SCORING;

/** WhatsApp messages from the website start with a course code such as [TRB-01]. */
export const REF_CODE_RE = /^\s*\[([A-Z]{3}-\d{2,4})\]/;
export const GENERIC_REF = "WEB-00";

/** phone_number_id used by simulated (demo) webhook events. */
export const DEMO_PHONE_NUMBER_ID = "DEMO";

/** Hours without any contact attempt after assignment before a new lead counts as neglected. */
export const NEGLECT_FIRST_CONTACT_HOURS = 24;
/** Days without activity before an open lead counts as stale. */
export const STALE_DAYS = 7;
