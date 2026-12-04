import type {
  ActivityAction,
  AssignmentKind,
  Channel,
  CourseStatus,
  FollowUpStatus,
  LeadSource,
  LeadStatus,
  Locale,
  LostReason,
  Outcome,
  PaymentKind,
  PaymentMethod,
  PaymentStatus,
  Priority,
  Role,
  SaleStatus,
  Scoring,
} from "./constants";
import type { Capability } from "./permissions";

export interface BaseDoc {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface Staff extends BaseDoc {
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  lastLoginAt: string | null;
  /** Permissions the owner granted to this person on top of their role. */
  extraCaps: Capability[];
  /** Receives new leads from round-robin assignment. */
  inRotation: boolean;
  /** Monthly targets (0 = none). */
  targetSales: number;
  targetRevenueDzd: number;
}

export interface Lead extends BaseDoc {
  phone: string | null;
  displayName: string | null;
  email: string | null;
  courseId: string | null;
  source: LeadSource;
  status: LeadStatus;
  priority: Priority;

  /** First employee the lead was ever given to. Never changes afterwards. */
  originalOwnerId: string | null;
  /** Employee responsible now. */
  assignedTo: string | null;
  assignedAt: string | null;
  /** Every employee who called, messaged or completed a follow-up on this lead. Only grows. */
  contributors: string[];

  firstAttemptAt: string | null;
  firstContactAt: string | null;
  lastContactAt: string | null;
  lastActivityAt: string;
  nextFollowUpAt: string | null;

  qualifiedAt: string | null;
  qualifiedBy: string | null;
  convertedAt: string | null;

  estimatedValueDzd: number | null;
  lostReason: LostReason | null;
  lostNote: string | null;
  lostAt: string | null;
  lostBy: string | null;
  reactivatedCount: number;

  // Where the lead came from.
  campaign: string | null;
  utmSource: string | null;
  utmContent: string | null;
  referredBy: string | null;
  adId: string | null;
  adTitle: string | null;
  ctwaClid: string | null;
  refCode: string | null;

  // WhatsApp conversation (when the WhatsApp Cloud API is connected).
  waUserId: string | null;
  waName: string | null;
  waUsername: string | null;
  firstMessage: string | null;
  lastMessageText: string | null;
  lastMessageAt: string | null;
  lastMessageDirection: "inbound" | "outbound" | null;
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  firstResponseAt: string | null;
  unreadCount: number;

  /** Answers from the website form (experience, certificate…). */
  profile: Record<string, string>;
  notes: string | null;
  tags: string[];
  isDemo: boolean;
}

export interface Referral {
  sourceType: string | null;
  sourceId: string | null;
  sourceUrl: string | null;
  headline: string | null;
  body: string | null;
  mediaType: string | null;
  ctwaClid: string | null;
}

export interface Message extends BaseDoc {
  leadId: string;
  waMessageId: string;
  direction: "inbound" | "outbound";
  type: string;
  body: string;
  timestamp: string;
  status: string | null;
  referral: Referral | null;
  isDemo: boolean;
  isHistory: boolean;
  processed: boolean;
}

export interface Course extends BaseDoc {
  name: string;
  nameAr: string | null;
  /** Matches the course id on the website (turbo, electricity, detailing…). */
  slug: string;
  /** Code used in website WhatsApp messages: [TRB-01]. */
  refCode: string;
  priceDzd: number | null;
  durationDays: number | null;
  description: string | null;
  status: CourseStatus;
  isDemo: boolean;
}

/** One line per change of the employee responsible for a lead. Append-only. */
export interface Assignment extends BaseDoc {
  leadId: string;
  fromId: string | null;
  toId: string | null;
  byId: string | null;
  kind: AssignmentKind;
  reason: string | null;
  isDemo: boolean;
}

/** A call, message or meeting with the prospect. Append-only. */
export interface Interaction extends BaseDoc {
  leadId: string;
  staffId: string;
  channel: Channel;
  outcome: Outcome;
  note: string | null;
  followupId: string | null;
  at: string;
  isDemo: boolean;
}

export interface FollowUp extends BaseDoc {
  leadId: string;
  assignedTo: string | null;
  dueAt: string;
  channel: Channel;
  note: string | null;
  status: FollowUpStatus;
  completedAt: string | null;
  completedBy: string | null;
  outcome: Outcome | null;
  /** Decided when completed: before the deadline plus the grace period. */
  onTime: boolean | null;
  /** Went past its deadline (plus grace) before it was done, rescheduled or cancelled. Never reset. */
  wasOverdue: boolean;
  createdBy: string | null;
  isDemo: boolean;
}

export interface Sale extends BaseDoc {
  leadId: string;
  courseId: string;
  studentName: string;
  phone: string | null;
  registrationDate: string;
  sessionLabel: string | null;
  amountDzd: number;
  paidDzd: number;
  paymentStatus: PaymentStatus;
  status: SaleStatus;

  /** Attribution, frozen when the registration is recorded. */
  originalOwnerId: string | null;
  ownerAtClose: string | null;
  contributors: string[];
  closerId: string;

  commissionDzd: number;
  verified: boolean;
  verifiedBy: string | null;
  verifiedAt: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  createdBy: string;
  notes: string | null;
  isDemo: boolean;
}

export interface Payment extends BaseDoc {
  saleId: string;
  leadId: string;
  kind: PaymentKind;
  amountDzd: number;
  method: PaymentMethod;
  paidOn: string;
  recordedBy: string;
  note: string | null;
  isDemo: boolean;
}

/** A manager's correction of who closed a registration. Append-only. */
export interface AttributionChange extends BaseDoc {
  saleId: string;
  leadId: string;
  fromCloserId: string;
  toCloserId: string;
  addedContributors: string[];
  reason: string;
  byId: string;
  isDemo: boolean;
}

export interface Activity extends BaseDoc {
  actorId: string | null;
  actorName: string;
  actorType: "user" | "system";
  action: ActivityAction;
  entityType: string;
  entityId: string | null;
  leadId: string | null;
  description: string;
  meta: Record<string, unknown>;
  /** Employees allowed to see this entry (owner and managers see everything). */
  visibleTo: string[];
  isDemo: boolean;
}

export interface Settings extends BaseDoc {
  academyName: string;
  academyNameAr: string | null;
  phone: string | null;
  whatsappNumber: string | null;
  email: string | null;
  address: string | null;
  crmLocale: Locale;
  soundDefault: boolean;
  autoAssign: "off" | "round_robin";
  assignCursor: number;
  autoContacted: boolean;
  scoring: Scoring;
  /** Percentage of the registration amount credited to the closer (0 = off). */
  commissionPercent: number;
}

export interface IntegrationState extends BaseDoc {
  webhookVerifiedAt: string | null;
  lastWebhookAt: string | null;
  lastWebhookOk: boolean | null;
  lastRealEventAt: string | null;
  lastDemoEventAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestDetail: Record<string, unknown> | null;
}

export interface WebhookEvent extends BaseDoc {
  status: "received" | "processed" | "failed" | "ignored";
  error: string | null;
  summary: string | null;
  payload: string;
  isDemo: boolean;
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  extraCaps: Capability[];
}
