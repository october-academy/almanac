// SPDX-License-Identifier: MIT
import { describe, expect, test } from "bun:test";
import {
  almanacBootstrap,
  captureClickId,
  initAlmanac,
  type PostHogLike,
} from "./index";

const CID = "66666666-6666-4666-8666-666666666666";

interface Call {
  type: string;
  [key: string]: unknown;
}

/** A fake posthog-js that records calls and simulates the $identify merge. */
function fakePosthog(anonId = "anon_random") {
  const calls: Call[] = [];
  let distinctId = anonId;
  const ph: PostHogLike = {
    register_once(props) {
      calls.push({ type: "register_once", props });
    },
    identify(id, set, setOnce) {
      // posthog-js uses the CURRENT (anonymous) distinct_id as $anon_distinct_id.
      calls.push({
        type: "$identify",
        distinct_id: id,
        $anon_distinct_id: distinctId,
        set,
        setOnce,
      });
      distinctId = id;
    },
    capture(event, props) {
      calls.push({ type: "capture", event, props });
    },
    get_distinct_id() {
      return distinctId;
    },
  };
  return {
    ph,
    calls,
    /** Simulate posthog.init({ bootstrap }) consuming an almanacBootstrap object. */
    initBootstrap(bootstrap: { distinctID?: string }) {
      if (bootstrap.distinctID) distinctId = bootstrap.distinctID;
    },
  };
}

describe("captureClickId", () => {
  test("reads click_id from the destination URL param", () => {
    expect(
      captureClickId({ url: `https://example.com/pricing?almanac_cid=${CID}` }),
    ).toBe(CID);
  });

  test("reads click_id from the first-party cookie", () => {
    expect(
      captureClickId({
        url: "https://example.com/pricing",
        cookie: `almanac_cid=${CID}`,
      }),
    ).toBe(CID);
  });

  test("URL beats cookie", () => {
    const other = "77777777-7777-4777-8777-777777777777";
    expect(
      captureClickId({
        url: `https://example.com/p?almanac_cid=${CID}`,
        cookie: `almanac_cid=${other}`,
      }),
    ).toBe(CID);
  });

  test("returns null when no valid click_id is present", () => {
    expect(
      captureClickId({ url: "https://example.com/p", cookie: "" }),
    ).toBeNull();
    expect(
      captureClickId({ url: "https://example.com/p?almanac_cid=guest" }),
    ).toBeNull();
  });
});

describe("almanacBootstrap", () => {
  test("sets the anonymous distinct_id to the click_id", () => {
    expect(almanacBootstrap(CID)).toEqual({
      distinctID: CID,
      isIdentifiedID: false,
    });
  });

  test("is empty when there is no click_id", () => {
    expect(almanacBootstrap(null)).toEqual({});
  });
});

describe("initAlmanac", () => {
  test("registers the click_id as a person property", () => {
    const { ph, calls } = fakePosthog();
    initAlmanac(ph, { clickId: CID });
    const reg = calls.find((c) => c.type === "register_once");
    expect(reg?.props).toEqual({ click_id: CID });
  });

  test("identify() merges the click into the user when bootstrapped", () => {
    // Start with an UNRELATED anon id, then simulate posthog.init({ bootstrap })
    // consuming almanacBootstrap(clickId) — that step is what makes the merge real,
    // so the assertion is not just echoing a pre-seeded value.
    const { ph, calls, initBootstrap } = fakePosthog();
    initBootstrap(almanacBootstrap(CID));
    const client = initAlmanac(ph, { clickId: CID });
    expect(client.clickId).toBe(CID);

    client.identify("user_7");
    const id = calls.find((c) => c.type === "$identify");
    expect(id?.distinct_id).toBe("user_7");
    expect(id?.$anon_distinct_id).toBe(CID);
  });

  test("warns (and the merge would miss) when posthog was NOT bootstrapped", () => {
    const warnings: string[] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.join(" "));
    };
    try {
      // No bootstrap: the anonymous id stays unrelated to the click_id.
      const { ph, calls } = fakePosthog("anon_random");
      const client = initAlmanac(ph, { clickId: CID });
      client.identify("user_7");
      const id = calls.find((c) => c.type === "$identify");
      // The merge keys on the WRONG anonymous person — the footgun this guards.
      expect(id?.$anon_distinct_id).toBe("anon_random");
      expect(id?.$anon_distinct_id).not.toBe(CID);
      expect(warnings.some((w) => w.includes("not the click_id"))).toBe(true);
    } finally {
      console.warn = originalWarn;
    }
  });

  test("ignores an invalid click_id but still works", () => {
    const { ph, calls } = fakePosthog();
    const client = initAlmanac(ph, { clickId: "not-a-uuid" });
    expect(client.clickId).toBeNull();
    expect(calls.find((c) => c.type === "register_once")).toBeUndefined();
    client.capture("landing_view");
    expect(calls.find((c) => c.type === "capture")?.event).toBe("landing_view");
  });
});
