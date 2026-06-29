// SPDX-License-Identifier: MIT
/**
 * Consent gate (SPEC §11, GDPR / Korea PIPA). The landing page calls this AFTER its
 * consent UI; the decision is appended to `consent_logs` and later gates enriched
 * events / ad-platform loopback (Meta CAPI, Google offline). Public endpoint (the
 * browser has no server API key), so inputs are validated: subject_id must be a real
 * click_id UUID. No decision = not granted (fail-closed).
 */
import { isSafeDistinctId } from "./almanac-core/runtime";
import { insertConsent } from "./ledger";
import { coarseCountry } from "./privacy";

interface ConsentEnv {
  DB: D1Database;
}

/** Purposes a subject can grant. `ad_tracking` gates the loopback (SPEC §9). */
export const CONSENT_PURPOSES = ["ad_tracking", "analytics", "all"] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * `POST /api/consent` — record a consent decision for a click_id. Body:
 * `{ subject_id, purpose?, granted, region? }`. `purpose` defaults to `ad_tracking`;
 * `region` defaults to the coarse CF country.
 */
export async function handleConsent(
  request: Request,
  env: ConsentEnv,
): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "invalid JSON body" }, 400);
  }

  const subjectId =
    typeof body.subject_id === "string" ? body.subject_id.trim() : "";
  // Only accept a real click_id — prevents arbitrary/forged consent rows.
  if (!isSafeDistinctId(subjectId)) {
    return json({ error: "subject_id must be a valid click_id" }, 400);
  }

  if (typeof body.granted !== "boolean") {
    return json({ error: "granted (boolean) is required" }, 400);
  }

  const purpose =
    typeof body.purpose === "string" &&
    (CONSENT_PURPOSES as readonly string[]).includes(body.purpose)
      ? (body.purpose as ConsentPurpose)
      : "ad_tracking";

  const region =
    typeof body.region === "string" && body.region
      ? body.region
      : coarseCountry(request.headers);

  await insertConsent(env.DB, {
    id: crypto.randomUUID(),
    subject_id: subjectId,
    purpose,
    granted: body.granted ? 1 : 0,
    region,
    created_at: Date.now(),
  });

  return json({
    ok: true,
    recorded: { subject_id: subjectId, purpose, granted: body.granted },
  });
}
