// SPDX-License-Identifier: MIT
/**
 * @almanac/web (Marker) — the browser half of the spine.
 *
 * It does three things and nothing more:
 *   1. captureClickId()   — recover the click_id the edge carried in (URL → cookie).
 *   2. almanacBootstrap()  — make posthog's ANONYMOUS distinct_id equal the click_id,
 *                            so the edge's personless `click` event belongs to this
 *                            browser's anonymous person.
 *   3. initAlmanac().identify(userId) — fire $identify; because the anon id IS the
 *      click_id, PostHog merges the anonymous click into the identified user. The
 *      attribution join closes here.
 *
 * posthog-js is a (optional) peer dependency — the host app owns the instance and
 * passes it in. This wrapper imports only "@almanac/core/runtime" (zod-free), so it
 * adds no third-party runtime dependency of its own.
 */
import {
  coerceClickId,
  readClickIdFromCookie,
  readClickIdFromUrl,
} from "@almanac/core/runtime";

/** The minimal posthog-js surface this wrapper uses (structural, version-agnostic). */
export interface PostHogLike {
  register_once(props: Record<string, unknown>): void;
  identify(
    distinctId: string,
    set?: Record<string, unknown>,
    setOnce?: Record<string, unknown>,
  ): void;
  capture(event: string, props?: Record<string, unknown>): void;
  get_distinct_id?(): string;
}

export interface CaptureOptions {
  /** Override the URL to read (defaults to the current page URL). */
  url?: string;
  /** Override the cookie string to read (defaults to document.cookie). */
  cookie?: string;
}

function currentUrl(): string | undefined {
  return typeof location !== "undefined" ? location.href : undefined;
}

function currentCookie(): string | undefined {
  return typeof document !== "undefined" ? document.cookie : undefined;
}

/**
 * Recover the click_id the edge carried in. The destination URL param wins (it
 * crosses the domain boundary from the shortener to the landing page); the
 * first-party cookie is the same-domain fallback. Returns null when neither holds a
 * valid id (the visitor arrived without an Almanac click).
 */
export function captureClickId(opts: CaptureOptions = {}): string | null {
  const url = opts.url ?? currentUrl();
  const cookie = opts.cookie ?? currentCookie();
  const fromUrl = url ? readClickIdFromUrl(url) : null;
  return fromUrl ?? readClickIdFromCookie(cookie ?? null);
}

export interface AlmanacBootstrap {
  distinctID?: string;
  isIdentifiedID?: boolean;
}

/**
 * Build the `bootstrap` config for `posthog.init(key, { bootstrap })` so the
 * anonymous distinct_id equals the click_id. This is what makes identify() merge
 * the edge click deterministically.
 *
 *   posthog.init(KEY, { bootstrap: almanacBootstrap(captureClickId()) })
 */
export function almanacBootstrap(clickId: string | null): AlmanacBootstrap {
  return clickId ? { distinctID: clickId, isIdentifiedID: false } : {};
}

export interface AlmanacClient {
  readonly clickId: string | null;
  getClickId(): string | null;
  /** Close the join: fire $identify(user_id) so the click merges into the user. */
  identify(userId: string, props?: Record<string, unknown>): void;
  capture(event: string, props?: Record<string, unknown>): void;
}

export interface InitOptions extends CaptureOptions {
  /** Provide a click_id explicitly instead of capturing it from URL/cookie. */
  clickId?: string | null;
}

/**
 * Wrap a posthog-js instance. Registers the click_id as a person property and
 * returns a small client whose identify() closes the attribution join.
 *
 * For the merge to be deterministic, the app should have initialized posthog with
 * `bootstrap: almanacBootstrap(captureClickId())` so the anon distinct_id is the
 * click_id.
 */
export function initAlmanac(
  posthog: PostHogLike,
  opts: InitOptions = {},
): AlmanacClient {
  const clickId =
    opts.clickId !== undefined
      ? coerceClickId(opts.clickId)
      : captureClickId(opts);

  if (clickId) {
    posthog.register_once({ click_id: clickId });
  }

  return {
    clickId,
    getClickId: () => clickId,
    identify(userId, props) {
      // If the host app forgot to bootstrap posthog with the click_id, its anon
      // distinct_id won't be the click_id and the merge silently keys on the
      // wrong anonymous person. Warn loudly so the footgun is visible.
      if (clickId && typeof posthog.get_distinct_id === "function") {
        const current = posthog.get_distinct_id();
        if (current !== clickId) {
          console.warn(
            `[almanac] posthog's anonymous distinct_id (${current}) is not the click_id (${clickId}); the click→user merge may not occur. Initialize posthog with bootstrap: almanacBootstrap(captureClickId()).`,
          );
        }
      }
      posthog.identify(userId, props);
    },
    capture(event, props) {
      posthog.capture(event, props);
    },
  };
}
