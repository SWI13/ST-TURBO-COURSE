import type { ActionFunctionArgs } from "react-router";
import { z } from "zod";
import { maskPhone, normalizeDzPhone } from "~/lib/phone";
import { SYSTEM_ACTOR } from "~/server/activity.server";
import { badRequest, jsonError } from "~/server/errors";
import { findCourseBySlug, sourceFromUtm, upsertLeadFromInquiry } from "~/server/leads.server";
import { assertSameOrigin, clientIp, getSettings, throttle } from "~/server/session.server";

const optional = (max: number) => z.string().trim().max(max).optional().nullable();

const input = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(6).max(30),
  email: optional(190),
  /** Website course id: turbo, electricity, detailing… */
  course: optional(80),
  notes: optional(1000),
  experience: optional(80),
  workedBefore: optional(80),
  hasCertificate: optional(80),
  utmSource: optional(120),
  utmCampaign: optional(160),
  utmContent: optional(160),
  variant: optional(40),
  fbclid: z.boolean().optional(),
  /** Honeypot: real visitors never fill this hidden field. */
  website: optional(200),
});

/**
 * POST /api/public/lead — the signup form on every course page of smacademy.online.
 * The only public write endpoint. It creates the lead (or updates the existing
 * one, never creating a duplicate) and returns nothing about existing students.
 */
export async function action({ request }: ActionFunctionArgs) {
  try {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    assertSameOrigin(request);
    const body = await request.json().catch(() => ({}));
    if (typeof body?.website === "string" && body.website.trim()) {
      return Response.json({ ok: true }); // bot: pretend success, store nothing
    }
    const parsed = input.safeParse(body);
    if (!parsed.success) {
      throw badRequest("Invalid form", { field: String(parsed.error.issues[0]?.path[0] ?? "") });
    }
    const data = parsed.data;
    const phone = normalizeDzPhone(data.phone);
    if (!phone) throw badRequest("Invalid phone number", { field: "phone" });

    await throttle(`form-ip:${clientIp(request)}`, 8, 10 * 60_000);
    await throttle(`form-phone:${phone}`, 2, 2 * 60_000);

    const course = await findCourseBySlug(data.course);
    const profile: Record<string, string> = {};
    if (data.experience) profile.experience = data.experience;
    if (data.workedBefore) profile.workedBefore = data.workedBefore;
    if (data.hasCertificate) profile.hasCertificate = data.hasCertificate;
    if (data.variant) profile.adVariant = data.variant;
    const fromAd = !!data.fbclid && !data.utmSource;

    await upsertLeadFromInquiry({
      phone,
      name: data.name,
      email: data.email || null,
      source: fromAd ? "facebook" : sourceFromUtm(data.utmSource, "website"),
      courseId: course?.id ?? null,
      message: data.notes || null,
      campaign: data.utmCampaign || null,
      utmSource: data.utmSource || null,
      utmContent: data.utmContent || null,
      profile,
      fromWebsite: true,
      actor: SYSTEM_ACTOR,
      settings: await getSettings(),
    });
    console.info(`[site] Website signup received (${maskPhone(phone)})`);
    return Response.json({ ok: true }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
