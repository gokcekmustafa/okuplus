import { z } from "zod/v3";

const dateSchema = z.coerce.date();

export const analyticsRangeSchema = z.object({
  from: dateSchema.optional(),
  to: dateSchema.optional(),
});

export const analyticsListQuerySchema = analyticsRangeSchema.extend({
  search: z.string().trim().max(120).optional(),
  tenantType: z.enum(["ORGANIZATION", "INDIVIDUAL"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const analyticsQuestionQuerySchema = analyticsRangeSchema.extend({
  skillCode: z.string().trim().min(1).max(80).optional(),
  source: z.enum(["LEARNING_PATH", "TRAINING", "ASSESSMENT", "ASSIGNMENT", "PRACTICE"]).optional(),
  result: z.enum(["CORRECT", "INCORRECT", "UNSCORED"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type AnalyticsRangeQuery = z.infer<typeof analyticsRangeSchema>;
export type AnalyticsListQuery = z.infer<typeof analyticsListQuerySchema>;
export type AnalyticsQuestionQuery = z.infer<typeof analyticsQuestionQuerySchema>;
