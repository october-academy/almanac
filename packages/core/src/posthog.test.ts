// SPDX-License-Identifier: MIT
import { describe, expect, test } from "bun:test";
import {
  buildClickEvent,
  buildIdentifiedEvent,
  buildIdentifyEvent,
  posthogIngestUrl,
} from "./posthog";

const CLICK_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "user_123";

describe("posthog payloads", () => {
  test("ingest URL is the personless /i/v0/e/ endpoint", () => {
    expect(posthogIngestUrl()).toBe("https://us.i.posthog.com/i/v0/e/");
    expect(posthogIngestUrl("eu")).toBe("https://eu.i.posthog.com/i/v0/e/");
  });

  test("click event is personless and keyed on click_id", () => {
    const body = buildClickEvent({
      apiKey: "phc_x",
      clickId: CLICK_ID,
      properties: { surface: "web", utm_source: "newsletter" },
      timestamp: "2026-01-01T00:00:00.000Z",
    });
    expect(body.event).toBe("click");
    expect(body.distinct_id).toBe(CLICK_ID);
    expect(body.properties.$process_person_profile).toBe(false);
    expect(body.properties.surface).toBe("web");
    expect(body.properties.utm_source).toBe("newsletter");
    expect(body.api_key).toBe("phc_x");
    expect(body.timestamp).toBe("2026-01-01T00:00:00.000Z");
  });

  test("identify merges click_id (anon) into user_id", () => {
    const body = buildIdentifyEvent({
      apiKey: "phc_x",
      userId: USER_ID,
      clickId: CLICK_ID,
    });
    expect(body.event).toBe("$identify");
    expect(body.distinct_id).toBe(USER_ID);
    expect(body.properties.$anon_distinct_id).toBe(CLICK_ID);
  });

  test("identify carries optional $set / $set_once", () => {
    const body = buildIdentifyEvent({
      apiKey: "k",
      userId: USER_ID,
      clickId: CLICK_ID,
      set: { plan: "pro" },
      setOnce: { click_id: CLICK_ID, first_touch: "newsletter" },
    });
    expect(body.properties.$set).toEqual({ plan: "pro" });
    expect(body.properties.$set_once).toEqual({
      click_id: CLICK_ID,
      first_touch: "newsletter",
    });
  });

  test("identify omits $set keys when not provided", () => {
    const body = buildIdentifyEvent({
      apiKey: "k",
      userId: USER_ID,
      clickId: CLICK_ID,
    });
    expect("$set" in body.properties).toBe(false);
    expect("$set_once" in body.properties).toBe(false);
  });

  test("identified event (e.g. payment) is keyed on user_id", () => {
    const body = buildIdentifiedEvent({
      apiKey: "k",
      event: "payment",
      userId: USER_ID,
      properties: { amount: 9900, currency: "USD" } as never,
    });
    expect(body.event).toBe("payment");
    expect(body.distinct_id).toBe(USER_ID);
    expect(body.properties.amount).toBe(9900);
  });
});
