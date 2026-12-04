import { hasTranslation, type TFunction } from "~/i18n";
import type { LeadSource, LeadStatus, PaymentStatus, Priority } from "~/lib/constants";

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
    public details: Record<string, unknown> | null = null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Calls a server procedure. Permissions and validation are enforced on the server. */
export async function api<T = unknown>(name: string, input: unknown = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/rpc/${name}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CRM-Request": "1" },
      body: JSON.stringify(input),
    });
  } catch {
    throw new ApiError("network", "Network error", 0);
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok) {
    if (response.status === 401 && !window.location.pathname.endsWith("/sign-in")) {
      window.location.assign("/admin/sign-in");
    }
    throw new ApiError(body?.code ?? "server_error", body?.message ?? "Server error", response.status, body?.details ?? null);
  }
  return body.data as T;
}

/** Localised, human message for any thrown error. */
export function errorMessage(t: TFunction, error: unknown): string {
  if (error instanceof ApiError) {
    const key = `crm.errors.${error.code}`;
    if (error.code === "invalid_input" && error.message) return error.message;
    return hasTranslation(key) ? t(key) : error.message || t("crm.errors.server_error");
  }
  return t("crm.errors.server_error");
}

// ── Visual vocabulary shared by every screen ────────────────────────────────
export const STATUS_TONE: Record<LeadStatus, string> = {
  new: "blue",
  contacted: "violet",
  interested: "teal",
  follow_up: "amber",
  registration_pending: "gold",
  converted: "emerald",
  lost: "rose",
};

/** Accent used for pipeline column markers. */
export const STATUS_COLOR: Record<LeadStatus, string> = {
  new: "#0ea5e9",
  contacted: "#8b5cf6",
  interested: "#14b8a6",
  follow_up: "#f59e0b",
  registration_pending: "#dc9024",
  converted: "#10b981",
  lost: "#e11d48",
};

export const SOURCE_TONE: Record<LeadSource, string> = {
  facebook: "blue",
  instagram: "violet",
  whatsapp: "emerald",
  website: "teal",
  referral: "gold",
  walk_in: "neutral",
  phone: "neutral",
  manual: "neutral",
};

export const PRIORITY_TONE: Record<Priority, string> = {
  low: "neutral",
  normal: "neutral",
  high: "amber",
  urgent: "rose",
};

export const PAYMENT_TONE: Record<PaymentStatus, string> = {
  unpaid: "rose",
  partial: "amber",
  paid: "emerald",
};
