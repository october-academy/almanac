// SPDX-License-Identifier: MIT
/**
 * Event taxonomy — the zod source of truth for Almanac's funnel events.
 *
 * This is the ONLY module in @almanac/core that imports zod. The Worker must never
 * import it (it bundles via the zod-free `@almanac/core/runtime` entry); web/tests
 * import it for validation + inferred types. v0.2+ codegen's this to JSON Schema +
 * Swift Codable for the satellite SDKs.
 */
import { z } from "zod";
import { SURFACES } from "./schema";

/** Widen a readonly literal tuple to the mutable shape `z.enum` expects. */
const asEnum = <T extends string>(arr: readonly T[]): [T, ...T[]] =>
  arr as unknown as [T, ...T[]];

/**
 * The full funnel, in order: ad → click → landing → download/signup → onboarding
 * → activation → revenue → churn.
 */
export const EVENT_NAMES = [
  "ad_click",
  "click",
  "landing_view",
  "app_download",
  "install",
  "app_open",
  "signup",
  "onboarding_step",
  "activation",
  "payment",
  "refund",
  "churn",
] as const;

export const eventNameSchema = z.enum(asEnum(EVENT_NAMES));
export type EventName = z.infer<typeof eventNameSchema>;

export const surfaceSchema = z.enum(asEnum(SURFACES));

/** Attribution keys shared by most events. `.passthrough()` keeps custom props. */
export const commonPropertiesSchema = z
  .object({
    click_id: z.string().uuid().optional(),
    user_id: z.string().optional(),
    surface: surfaceSchema.optional(),
    season: z.string().optional(),
    utm_source: z.string().optional(),
    utm_medium: z.string().optional(),
    utm_campaign: z.string().optional(),
    utm_content: z.string().optional(),
    utm_term: z.string().optional(),
    gclid: z.string().optional(),
    fbclid: z.string().optional(),
    ttclid: z.string().optional(),
    msclkid: z.string().optional(),
    li_fat_id: z.string().optional(),
    referrer: z.string().optional(),
  })
  .passthrough();

export type CommonProperties = z.infer<typeof commonPropertiesSchema>;

/** `payment` / `refund` carry revenue. amount is in minor units (e.g. cents). */
export const conversionKindSchema = z.enum(["one_time", "subscription"]);
export type ConversionKind = z.infer<typeof conversionKindSchema>;

export const paymentPropertiesSchema = commonPropertiesSchema.extend({
  provider: z.string(),
  provider_txn_id: z.string(),
  kind: conversionKindSchema,
  amount: z.number().int().nonnegative(),
  currency: z.string().length(3),
  status: z.enum(["paid", "refunded"]).default("paid"),
});

export type PaymentProperties = z.infer<typeof paymentPropertiesSchema>;

/** The capture envelope sent to PostHog's ingest endpoint. */
export const almanacEventSchema = z.object({
  event: eventNameSchema,
  distinct_id: z.string().min(1),
  properties: commonPropertiesSchema.optional(),
  timestamp: z.string().optional(),
});

export type AlmanacEvent = z.infer<typeof almanacEventSchema>;
