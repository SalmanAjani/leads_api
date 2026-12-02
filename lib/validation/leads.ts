import { parsePhoneNumberFromString } from "libphonenumber-js";
import { z } from "zod";

export const LEAD_SOURCES = [
  "website",
  "instagram",
  "facebook",
  "phone",
  "referral",
] as const;

export const LEAD_STATUSES = [
  "new",
  "contacted",
  "qualified",
  "closed_won",
  "closed_lost",
] as const;

export const DEFAULT_LEADS_LIMIT = 20;
export const MAX_LEADS_LIMIT = 100;
export const NOTE_MAX_LENGTH = 2000;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

const ALLOWED_STATUS_TRANSITIONS: Record<LeadStatus, readonly LeadStatus[]> = {
  new: ["contacted", "closed_lost"],
  contacted: ["qualified", "closed_lost"],
  qualified: ["closed_won", "closed_lost"],
  closed_won: [],
  closed_lost: [],
};

export function isAllowedStatusTransition(
  currentStatus: LeadStatus,
  nextStatus: LeadStatus
): boolean {
  if (currentStatus === nextStatus) {
    return true;
  }
  return ALLOWED_STATUS_TRANSITIONS[currentStatus].includes(nextStatus);
}

export function normalizeCanadianPhone(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const parsed = parsePhoneNumberFromString(trimmed, "CA");
  if (!parsed || !parsed.isValid() || parsed.country !== "CA") {
    return null;
  }

  return parsed.number;
}

export const createLeadSchema = z.strictObject({
  name: z.string().trim().min(1, "Name is required"),
  phone: z
    .string()
    .trim()
    .min(1, "Phone is required")
    .transform((value, ctx) => {
      const normalized = normalizeCanadianPhone(value);
      if (!normalized) {
        ctx.addIssue({
          code: "custom",
          message: "Phone must be a valid Canadian phone number",
        });
        return z.NEVER;
      }
      return normalized;
    }),
  email: z.string().trim().email("Invalid email address").nullish(),
  source: z.enum(LEAD_SOURCES),
  budget: z
    .number()
    .finite("Budget must be a finite number")
    .nonnegative("Budget cannot be negative")
    .nullish(),
  looking_for: z
    .string()
    .trim()
    .transform((value) => (value.length > 0 ? value : null))
    .nullish(),
});

export type CreateLeadInput = z.infer<typeof createLeadSchema>;

const leadCursorPayloadSchema = z.strictObject({
  created_at: z.string().datetime({ offset: true }),
  id: z.string().uuid(),
});

export type LeadCursor = z.infer<typeof leadCursorPayloadSchema>;

export function encodeLeadCursor(cursor: LeadCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodeLeadCursor(rawCursor: string): LeadCursor | null {
  if (!rawCursor || !/^[A-Za-z0-9_-]+$/.test(rawCursor)) {
    return null;
  }

  try {
    const decoded = Buffer.from(rawCursor, "base64url").toString("utf8");
    const parsedJson: unknown = JSON.parse(decoded);
    const validated = leadCursorPayloadSchema.safeParse(parsedJson);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}

export const listLeadsQuerySchema = z.object({
  status: z.enum(LEAD_STATUSES).optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  limit: z
    .string()
    .regex(/^\d+$/, "Limit must be an integer")
    .transform(Number)
    .pipe(
      z
        .number()
        .int()
        .min(1, "Limit must be at least 1")
        .max(MAX_LEADS_LIMIT, `Limit must be at most ${MAX_LEADS_LIMIT}`)
    )
    .default(DEFAULT_LEADS_LIMIT),
  cursor: z
    .string()
    .min(1, "Invalid cursor")
    .transform((value, ctx) => {
      const decoded = decodeLeadCursor(value);
      if (!decoded) {
        ctx.addIssue({
          code: "custom",
          message: "Invalid cursor",
        });
        return z.NEVER;
      }
      return decoded;
    })
    .optional(),
});

export type ListLeadsQuery = z.infer<typeof listLeadsQuerySchema>;

export const leadIdSchema = z.string().uuid("Invalid lead ID");

export const updateLeadSchema = z
  .strictObject({
    status: z.enum(LEAD_STATUSES).optional(),
    note: z
      .string()
      .trim()
      .min(1, "Note cannot be empty")
      .max(
        NOTE_MAX_LENGTH,
        `Note must be at most ${NOTE_MAX_LENGTH} characters`
      )
      .optional(),
  })
  .refine(
    (data) => data.status !== undefined || data.note !== undefined,
    {
      message: "At least one of status or note must be provided",
    }
  );

export type UpdateLeadInput = z.infer<typeof updateLeadSchema>;
