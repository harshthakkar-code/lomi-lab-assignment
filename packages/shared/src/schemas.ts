import { z } from "zod";
import { DOCUMENT_TYPES } from "./fields.js";
import { REVIEW_DECISIONS } from "./status.js";

export const createDocumentSchema = z.object({
  type: z.enum(DOCUMENT_TYPES as [string, ...string[]]),
  title: z.string().min(1).max(500).optional(),
});

export const reviewBodySchema = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("approved"),
  }),
  z.object({
    decision: z.literal("corrected"),
    value: z.string().min(1),
    note: z.string().max(2000).optional(),
  }),
]);

export type ReviewBody = z.infer<typeof reviewBodySchema>;

export const progressSchema = z.object({
  pending: z.number(),
  approved: z.number(),
  corrected: z.number(),
  carriedOver: z.number(),
  gaps: z.number(),
});

export type ProgressCounts = z.infer<typeof progressSchema>;

export { REVIEW_DECISIONS };
