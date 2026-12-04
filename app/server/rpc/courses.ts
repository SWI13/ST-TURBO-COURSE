import { z } from "zod";
import { COURSE_STATUSES } from "~/lib/constants";
import type { Course } from "~/lib/types";
import { logActivity } from "../activity.server";
import { db } from "../db.server";
import { HttpError, notFound } from "../errors";
import { ConflictError } from "../store/index.server";
import { rpc, zId, zMoney, zNullableText, zText } from "./core";

const zSlug = z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,60}$/, "Use lowercase letters, numbers and dashes");
const zRef = z.string().trim().toUpperCase().regex(/^[A-Z]{3}-\d{2,4}$/, "Use the format ABC-01");

const fields = {
  name: zText(160).min(2),
  nameAr: zNullableText(160),
  slug: zSlug,
  refCode: zRef,
  priceDzd: zMoney.nullable(),
  durationDays: z.number().int().min(0).max(3650).nullable(),
  description: zNullableText(4000),
  status: z.enum(COURSE_STATUSES),
};

const conflict = (error: unknown): never => {
  if (error instanceof ConflictError) {
    throw new HttpError(409, "course_taken", "Another course already uses this web id or code", { field: "slug" });
  }
  throw error;
};

export const courseProcedures = {
  "courses.create": rpc({
    cap: "catalog.manage",
    input: z.object(fields),
    async run({ user }, input) {
      const course = await db.create<Course>("courses", { ...input, isDemo: false }).catch(conflict);
      await logActivity({
        actor: user,
        action: "course_created",
        entityType: "course",
        entityId: course.id,
        description: `Course ${course.name} created`,
        meta: { name: course.name, priceDzd: course.priceDzd },
      });
      return course;
    },
  }),

  "courses.update": rpc({
    cap: "catalog.manage",
    input: z.object({ id: zId, patch: z.object(fields).partial() }),
    async run({ user }, { id, patch }) {
      const course = await db.get<Course>("courses", id);
      if (!course) throw notFound("Course");
      const updated = await db.update<Course>("courses", id, patch).catch(conflict);
      await logActivity({
        actor: user,
        action: "course_updated",
        entityType: "course",
        entityId: id,
        description: `Course ${updated.name} updated (${Object.keys(patch).join(", ")})`,
        meta: { before: Object.fromEntries(Object.keys(patch).map((k) => [k, (course as unknown as Record<string, unknown>)[k]])), after: patch },
      });
      return updated;
    },
  }),
};
