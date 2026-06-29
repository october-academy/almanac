// SPDX-License-Identifier: MIT
/**
 * Proof — without any network — that the spine closes: an anonymous click_id minted
 * at the edge merges into the signed-up user on the client. This is the example's
 * acceptance test (DoD: "signup merges click to user").
 */
import { describe, expect, test } from "bun:test";
import { buildClickEvent, buildIdentifyEvent } from "@almanac/core/runtime";
import {
  almanacBootstrap,
  captureClickId,
  initAlmanac,
  type PostHogLike,
} from "@almanac/web";

describe("minimal signup merge", () => {
  test("an anonymous click_id merges into the signed-up user", () => {
    const clickId = "88888888-8888-4888-8888-888888888888";

    // (1) The edge fired a personless `click` keyed on click_id.
    const click = buildClickEvent({ apiKey: "phc_test", clickId });
    expect(click.event).toBe("click");
    expect(click.distinct_id).toBe(clickId);
    expect(click.properties.$process_person_profile).toBe(false);

    // (2) The landing page recovers click_id from the destination URL.
    const recovered = captureClickId({
      url: `https://app.example.com/welcome?almanac_cid=${clickId}`,
    });
    expect(recovered).toBe(clickId);

    // (3) posthog is bootstrapped so the anonymous distinct_id == click_id.
    let anonId = almanacBootstrap(recovered).distinctID as string;
    expect(anonId).toBe(clickId);

    const identifies: Array<{ distinct_id: string; anon: string }> = [];
    const ph: PostHogLike = {
      register_once() {},
      identify(id) {
        identifies.push({ distinct_id: id, anon: anonId });
        anonId = id;
      },
      capture() {},
    };

    // (4) Signup closes the join.
    const almanac = initAlmanac(ph, { clickId: recovered });
    almanac.identify("user_123");

    expect(identifies).toHaveLength(1);
    expect(identifies[0]?.distinct_id).toBe("user_123");
    expect(identifies[0]?.anon).toBe(clickId);

    // (5) The same join key also drives a server-side identify (connectors, v0.2).
    const serverIdentify = buildIdentifyEvent({
      apiKey: "phc_test",
      userId: "user_123",
      clickId,
    });
    expect(serverIdentify.properties.$anon_distinct_id).toBe(clickId);
  });
});
