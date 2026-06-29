// SPDX-License-Identifier: MIT
import { describe, expect, test } from "bun:test";
import { parseDevice } from "../src/device";

/** Build a minimal header getter from a lowercase-keyed map. */
function headers(map: Record<string, string>) {
  return {
    get(name: string): string | null {
      return map[name.toLowerCase()] ?? null;
    },
  };
}

const UA = {
  chromeMac:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  safariIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  firefoxWin:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0",
  edgeWin:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0",
  androidPhone:
    "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
  androidTablet:
    "Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
};

describe("device detection (no ua-parser-js)", () => {
  test("Chrome on macOS desktop", () => {
    const d = parseDevice(headers({ "user-agent": UA.chromeMac }));
    expect(d.browser).toBe("Chrome");
    expect(d.os).toBe("macOS");
    expect(d.deviceType).toBe("desktop");
  });

  test("Safari on iOS phone", () => {
    const d = parseDevice(headers({ "user-agent": UA.safariIos }));
    expect(d.browser).toBe("Safari");
    expect(d.os).toBe("iOS");
    expect(d.deviceType).toBe("mobile");
  });

  test("Firefox on Windows desktop", () => {
    const d = parseDevice(headers({ "user-agent": UA.firefoxWin }));
    expect(d.browser).toBe("Firefox");
    expect(d.os).toBe("Windows");
    expect(d.deviceType).toBe("desktop");
  });

  test("Edge is detected before Chrome", () => {
    const d = parseDevice(headers({ "user-agent": UA.edgeWin }));
    expect(d.browser).toBe("Edge");
    expect(d.os).toBe("Windows");
  });

  test("Android phone vs tablet (Mobile token)", () => {
    expect(
      parseDevice(headers({ "user-agent": UA.androidPhone })).deviceType,
    ).toBe("mobile");
    expect(
      parseDevice(headers({ "user-agent": UA.androidTablet })).deviceType,
    ).toBe("tablet");
  });

  test("cf-device-type overrides UA heuristics", () => {
    const d = parseDevice(
      headers({ "user-agent": UA.chromeMac, "cf-device-type": "tablet" }),
    );
    expect(d.deviceType).toBe("tablet");
  });

  test("Client Hints fill in when UA is empty", () => {
    const d = parseDevice(
      headers({
        "user-agent": "",
        "sec-ch-ua":
          '"Chromium";v="120", "Google Chrome";v="120", "Not?A_Brand";v="99"',
        "sec-ch-ua-platform": '"Windows"',
        "sec-ch-ua-mobile": "?1",
      }),
    );
    expect(d.browser).toBe("Chrome");
    expect(d.os).toBe("Windows");
    expect(d.deviceType).toBe("mobile");
  });

  test("unknown UA degrades gracefully", () => {
    const d = parseDevice(headers({ "user-agent": "curl/8.4.0" }));
    expect(d.browser).toBe("");
    expect(d.deviceType).toBe("desktop");
  });
});
