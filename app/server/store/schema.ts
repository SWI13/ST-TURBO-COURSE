/**
 * Data model. One definition drives:
 *  - Appwrite provisioning (tables, columns, indexes) on first start,
 *  - field whitelisting and JSON (de)serialisation in the Appwrite driver,
 *  - unique constraints in the local and Redis drivers.
 */

export type FieldType = "string" | "text" | "int" | "float" | "bool" | "datetime" | "json" | "strings";

export interface FieldDef {
  type: FieldType;
  /** Max length for `string` (default 255). */
  size?: number;
  required?: boolean;
  /** For `bool`: keep null as "not known yet" instead of reading it as false. */
  nullable?: boolean;
}

export interface IndexDef {
  fields: string[];
  unique?: boolean;
}

export interface CollectionDef {
  fields: Record<string, FieldDef>;
  indexes: IndexDef[];
}

const s = (size = 255, required = false): FieldDef => ({ type: "string", size, required });
const text: FieldDef = { type: "text" };
const int: FieldDef = { type: "int" };
const bool: FieldDef = { type: "bool" };
const triBool: FieldDef = { type: "bool", nullable: true };
const date: FieldDef = { type: "datetime" };
const json: FieldDef = { type: "json" };
const strings: FieldDef = { type: "strings" };

export const SCHEMA = {
  staff: {
    fields: {
      name: s(120, true),
      email: s(190, true),
      role: s(20, true),
      isActive: bool,
      lastLoginAt: date,
      extraCaps: strings,
      inRotation: bool,
      targetSales: int,
      targetRevenueDzd: int,
    },
    indexes: [{ fields: ["email"], unique: true }, { fields: ["role"] }],
  },
  leads: {
    fields: {
      phone: s(20),
      displayName: s(160),
      email: s(190),
      courseId: s(40),
      source: s(20, true),
      status: s(30, true),
      priority: s(10, true),
      originalOwnerId: s(40),
      assignedTo: s(40),
      assignedAt: date,
      contributors: strings,
      firstAttemptAt: date,
      firstContactAt: date,
      lastContactAt: date,
      lastActivityAt: date,
      nextFollowUpAt: date,
      qualifiedAt: date,
      qualifiedBy: s(40),
      convertedAt: date,
      estimatedValueDzd: int,
      lostReason: s(30),
      lostNote: s(500),
      lostAt: date,
      lostBy: s(40),
      reactivatedCount: int,
      campaign: s(160),
      utmSource: s(120),
      utmContent: s(160),
      referredBy: s(160),
      adId: s(64),
      adTitle: s(300),
      ctwaClid: s(400),
      refCode: s(12),
      waUserId: s(160),
      waName: s(160),
      waUsername: s(80),
      firstMessage: text,
      lastMessageText: text,
      lastMessageAt: date,
      lastMessageDirection: s(10),
      lastInboundAt: date,
      lastOutboundAt: date,
      firstResponseAt: date,
      unreadCount: int,
      profile: json,
      notes: text,
      tags: strings,
      isDemo: bool,
    },
    indexes: [
      { fields: ["phone"], unique: true },
      { fields: ["waUserId"] },
      { fields: ["assignedTo"] },
      { fields: ["status"] },
      { fields: ["lastActivityAt"] },
    ],
  },
  messages: {
    fields: {
      leadId: s(40, true),
      waMessageId: s(200, true),
      direction: s(10, true),
      type: s(30, true),
      body: text,
      timestamp: date,
      status: s(20),
      referral: json,
      isDemo: bool,
      isHistory: bool,
      processed: bool,
    },
    indexes: [{ fields: ["waMessageId"], unique: true }, { fields: ["leadId"] }, { fields: ["timestamp"] }],
  },
  courses: {
    fields: {
      name: s(160, true),
      nameAr: s(160),
      slug: s(80, true),
      refCode: s(12, true),
      priceDzd: int,
      durationDays: int,
      description: text,
      status: s(20, true),
      isDemo: bool,
    },
    indexes: [{ fields: ["slug"], unique: true }, { fields: ["refCode"], unique: true }],
  },
  assignments: {
    fields: {
      leadId: s(40, true),
      fromId: s(40),
      toId: s(40),
      byId: s(40),
      kind: s(20, true),
      reason: s(300),
      isDemo: bool,
    },
    indexes: [{ fields: ["leadId"] }, { fields: ["toId"] }],
  },
  interactions: {
    fields: {
      leadId: s(40, true),
      staffId: s(40, true),
      channel: s(20, true),
      outcome: s(30, true),
      note: text,
      followupId: s(40),
      at: date,
      isDemo: bool,
    },
    indexes: [{ fields: ["leadId"] }, { fields: ["staffId"] }, { fields: ["at"] }],
  },
  followups: {
    fields: {
      leadId: s(40, true),
      assignedTo: s(40),
      dueAt: date,
      channel: s(20, true),
      note: text,
      status: s(12, true),
      completedAt: date,
      completedBy: s(40),
      outcome: s(30),
      onTime: triBool,
      wasOverdue: bool,
      createdBy: s(40),
      isDemo: bool,
    },
    indexes: [{ fields: ["leadId"] }, { fields: ["assignedTo"] }, { fields: ["status"] }, { fields: ["dueAt"] }],
  },
  sales: {
    fields: {
      leadId: s(40, true),
      courseId: s(40, true),
      studentName: s(160, true),
      phone: s(20),
      registrationDate: s(10, true),
      sessionLabel: s(120),
      amountDzd: int,
      paidDzd: int,
      paymentStatus: s(12, true),
      status: s(12, true),
      originalOwnerId: s(40),
      ownerAtClose: s(40),
      contributors: strings,
      closerId: s(40, true),
      commissionDzd: int,
      verified: bool,
      verifiedBy: s(40),
      verifiedAt: date,
      cancelledAt: date,
      cancelledBy: s(40),
      cancelReason: s(500),
      createdBy: s(40, true),
      notes: text,
      isDemo: bool,
    },
    indexes: [{ fields: ["leadId"] }, { fields: ["closerId"] }, { fields: ["courseId"] }, { fields: ["registrationDate"] }],
  },
  payments: {
    fields: {
      saleId: s(40, true),
      leadId: s(40, true),
      kind: s(10, true),
      amountDzd: int,
      method: s(20, true),
      paidOn: s(10, true),
      recordedBy: s(40, true),
      note: s(500),
      isDemo: bool,
    },
    indexes: [{ fields: ["saleId"] }],
  },
  attribution_changes: {
    fields: {
      saleId: s(40, true),
      leadId: s(40, true),
      fromCloserId: s(40, true),
      toCloserId: s(40, true),
      addedContributors: strings,
      reason: s(500, true),
      byId: s(40, true),
      isDemo: bool,
    },
    indexes: [{ fields: ["saleId"] }],
  },
  activity: {
    fields: {
      actorId: s(40),
      actorName: s(120, true),
      actorType: s(10, true),
      action: s(40, true),
      entityType: s(30, true),
      entityId: s(40),
      leadId: s(40),
      description: s(600, true),
      meta: json,
      visibleTo: strings,
      isDemo: bool,
    },
    indexes: [{ fields: ["leadId"] }, { fields: ["action"] }, { fields: ["actorId"] }],
  },
  settings: {
    fields: {
      academyName: s(160, true),
      academyNameAr: s(160),
      phone: s(30),
      whatsappNumber: s(20),
      email: s(190),
      address: s(300),
      crmLocale: s(5, true),
      soundDefault: bool,
      autoAssign: s(20, true),
      assignCursor: int,
      autoContacted: bool,
      scoring: json,
      commissionPercent: { type: "float" },
    },
    indexes: [],
  },
  integration: {
    fields: {
      webhookVerifiedAt: date,
      lastWebhookAt: date,
      lastWebhookOk: triBool,
      lastRealEventAt: date,
      lastDemoEventAt: date,
      lastError: s(600),
      lastErrorAt: date,
      lastTestAt: date,
      lastTestOk: triBool,
      lastTestDetail: json,
    },
    indexes: [],
  },
  webhook_events: {
    fields: {
      status: s(20, true),
      error: s(600),
      summary: s(300),
      payload: text,
      isDemo: bool,
    },
    indexes: [{ fields: ["status"] }],
  },
} satisfies Record<string, CollectionDef>;

export type Collection = keyof typeof SCHEMA;
export const COLLECTIONS = Object.keys(SCHEMA) as Collection[];

/** Collections that are never edited or deleted once written (except demo cleanup). */
export const APPEND_ONLY: Collection[] = ["activity", "assignments", "interactions", "attribution_changes", "payments"];
