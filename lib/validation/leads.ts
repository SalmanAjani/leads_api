import { parsePhoneNumberFromString } from "libphonenumber-js";
import { z } from "zod";

export const LEAD_SOURCES = [
  "website",
  "instagram",
  "facebook",
  "phone",
  "referral",
] as const;

export const createLeadSchema = z.strictObject({
  name: z.string().trim().min(1, "Name is required"),
  phone: z
    .string()
    .trim()
    .min(1, "Phone is required")
    .transform((value, ctx) => {
      const parsed = parsePhoneNumberFromString(value, "CA");
      if (!parsed || !parsed.isValid() || parsed.country !== "CA") {
        ctx.addIssue({
          code: "custom",
          message: "Phone must be a valid Canadian phone number",
        });
        return z.NEVER;
      }
      return parsed.number;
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
