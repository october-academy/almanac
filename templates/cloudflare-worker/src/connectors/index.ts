// SPDX-License-Identifier: MIT
/**
 * Rail-agnostic conversion handler (SPEC §8). Implemented once; every connector
 * plugs in by normalizing its webhook to a `Conversion`. Flow per webhook:
 *
 *   verify (per-rail HMAC) → parse → resolve join (click_id ⇄ user_id)
 *     → D1 identity stitch + conversion insert (source of truth, idempotent)
 *     → (background) PostHog $identify safety-net + payment/refund event
 *
 * The D1 writes are awaited so the ledger is durable before we 2xx the rail; the
 * PostHog sends are backgrounded via waitUntil. Non-revenue events are acked 200
 * so the rail stops retrying.
 */
import type { ConversionRow } from "../almanac-core/runtime";
import {
  clickExists,
  clickIdForUser,
  conversionId,
  getClickRow,
  hasAdTrackingConsent,
  insertConversion,
  insertIdentity,
  userIdForClick,
} from "../ledger";
import { captureWorkerException } from "../lib/error-tracking";
import { dispatchLoopback, type LoopbackEnv } from "../loopback";
import { minorToMajor } from "../loopback/types";
import { sendIdentifiedEvent, sendIdentify } from "../posthog";
import { paddleConnector } from "./paddle";
import { polarConnector } from "./polar";
import { stripeConnector } from "./stripe";
import type { ConnectorId, Conversion, PaymentConnector } from "./types";

/** Registry of implemented rails. Others 404 until built (SPEC §8 build order). */
export const CONNECTORS: Partial<Record<ConnectorId, PaymentConnector>> = {
  polar: polarConnector,
  stripe: stripeConnector,
  paddle: paddleConnector,
};

/** Env fields the handler needs (a structural subset of the Worker Env). */
export interface ConnectorEnv extends LoopbackEnv {
  DB: D1Database;
  POSTHOG_API_KEY?: string;
  POSTHOG_REGION?: string;
  POLAR_WEBHOOK_SECRET?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  PADDLE_WEBHOOK_SECRET?: string;
}

/** The webhook signing secret env var for a rail (e.g. polar → POLAR_WEBHOOK_SECRET). */
function secretFor(env: ConnectorEnv, id: ConnectorId): string | undefined {
  const bag = env as unknown as Record<string, string | undefined>;
  return bag[`${id.toUpperCase()}_WEBHOOK_SECRET`];
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export interface RecordResult {
  joined: boolean;
  click_id: string | null;
  user_id: string | null;
}

/**
 * Resolve the join, persist the conversion, and fire PostHog. Exported for tests
 * that want to drive the handler past signature verification.
 */
export async function recordConversion(
  provider: ConnectorId,
  conversion: Conversion,
  env: ConnectorEnv,
  ctx: ExecutionContext,
): Promise<RecordResult> {
  const now = Date.now();
  let clickId = conversion.joinKey;
  let userId = conversion.externalUserId ?? null;

  // Fill the missing side of the join from prior stitches.
  if (clickId && !userId) userId = await userIdForClick(env.DB, clickId);
  if (!clickId && userId) clickId = await clickIdForUser(env.DB, userId);

  const joined = clickId !== null && (await clickExists(env.DB, clickId));

  // The connector is itself a stitch point: record click→user when we have both.
  if (clickId && userId) {
    await insertIdentity(env.DB, {
      click_id: clickId,
      user_id: userId,
      surface: null,
      identified_at: now,
    });
  }

  const row: ConversionRow = {
    id: conversionId(provider, conversion.providerTxnId, conversion.status),
    click_id: clickId,
    user_id: userId,
    provider,
    provider_txn_id: conversion.providerTxnId,
    kind: conversion.kind,
    amount: conversion.amount,
    currency: conversion.currency,
    status: conversion.status,
    created_at: now,
  };
  await insertConversion(env.DB, row);

  const distinctId = userId ?? clickId;
  const eventName = conversion.status === "refunded" ? "refund" : "payment";
  ctx.waitUntil(
    (async () => {
      if (userId && clickId) await sendIdentify(env, userId, clickId);
      if (distinctId) {
        await sendIdentifiedEvent(env, eventName, distinctId, {
          provider,
          provider_txn_id: conversion.providerTxnId,
          amount: conversion.amount,
          currency: conversion.currency,
          kind: conversion.kind,
          status: conversion.status,
          ...(clickId ? { click_id: clickId } : {}),
        });
      }
    })().catch((err) => {
      console.error(`[webhook] ${provider} posthog send failed:`, err);
      captureWorkerException(env, ctx, err, {
        properties: { operation: "webhook_posthog", provider },
      });
    }),
  );

  // Ad-platform loopback (SPEC §9) — paid only, gated on landing-page consent, using
  // the first-party gclid/fbclid from the D1 click row (never re-sent to PostHog).
  if (conversion.status === "paid" && clickId) {
    const subject = clickId;
    ctx.waitUntil(
      (async () => {
        if (!(await hasAdTrackingConsent(env.DB, subject))) return;
        const click = await getClickRow(env.DB, subject);
        if (!click || (!click.gclid && !click.fbclid)) return;
        await dispatchLoopback(env, {
          eventId: `${provider}:${conversion.providerTxnId}`,
          value: minorToMajor(conversion.amount, conversion.currency),
          currency: conversion.currency,
          eventTimeSec: Math.floor(now / 1000),
          fbclid: click.fbclid,
          gclid: click.gclid,
          email: conversion.email ?? null,
          sourceUrl: click.target_url ?? undefined,
        });
      })().catch((err) => {
        console.error(`[webhook] ${provider} loopback failed:`, err);
        captureWorkerException(env, ctx, err, {
          properties: { operation: "webhook_loopback", provider },
        });
      }),
    );
  }

  return { joined, click_id: clickId, user_id: userId };
}

/**
 * Entry point for `POST /api/webhooks/{provider}`. Verifies, parses, and records.
 */
export async function handleWebhook(
  providerParam: string,
  request: Request,
  env: ConnectorEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  const id = providerParam as ConnectorId;
  const connector = CONNECTORS[id];
  if (!connector) return json({ error: "unknown provider" }, 404);

  const secret = secretFor(env, id);
  if (!secret) {
    console.error(`[webhook] ${id}: webhook secret not configured`);
    return json({ error: "server misconfigured" }, 500);
  }

  const body = await request.text();
  const verified = await connector.verify({
    body,
    headers: request.headers,
    secret,
  });
  if (!verified) return json({ error: "invalid signature" }, 401);

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(body);
  } catch {
    return json({ error: "invalid JSON body" }, 400);
  }

  const conversion = connector.parse(parsedBody);
  if (!conversion) return json({ ok: true, ignored: true });

  try {
    const result = await recordConversion(id, conversion, env, ctx);
    return json({ ok: true, ...result });
  } catch (err) {
    console.error(`[webhook] ${id}: record failed:`, err);
    captureWorkerException(env, ctx, err, {
      properties: { operation: "webhook_record", provider: id },
    });
    return json({ error: "internal error" }, 500);
  }
}
