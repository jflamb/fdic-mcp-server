import { z } from "zod";

export const CommonQuerySchema = z.object({
  filters: z
    .string()
    .optional()
    .describe(
      'ElasticSearch filter (AND/OR, quotes, [min TO max]). E.g., STNAME:"California", ACTIVE:1 AND ASSET:[1000000 TO *]',
    ),
  fields: z
    .string()
    .optional()
    .describe(
      "Comma-separated ALL_CAPS FDIC fields (e.g., NAME,CERT,ASSET,DEP,STALP). Empty = all.",
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(10_000)
    .default(20)
    .describe("Max records (1-10000)."),
  offset: z
    .number()
    .int()
    .min(0)
    .default(0)
    .describe("Records to skip."),
  sort_by: z
    .string()
    .optional()
    .describe("Sort field (e.g., ASSET, NAME, FAILDATE)."),
  sort_order: z
    .enum(["ASC", "DESC"])
    .default("ASC")
    .describe("Sort direction."),
});

export const CertSchema = z.object({
  cert: z
    .number()
    .int()
    .positive()
    .describe("FDIC Certificate Number."),
  fields: z
    .string()
    .optional()
    .describe("Comma-separated FDIC fields to return."),
});
