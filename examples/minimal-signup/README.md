# minimal-signup

The smallest end-to-end proof of the Almanac spine: an anonymous edge `click_id`
merges into the signed-up user.

## The proof (no network)

`src/merge.test.ts` walks the whole spine deterministically — edge personless
`click` → landing-page `captureClickId()` → `posthog.init({ bootstrap })` →
`identify(userId)` — and asserts the `$identify` carries `$anon_distinct_id =
click_id`. Run it:

```bash
bun test
```

## The real integration

`src/main.ts` is the browser code you'd ship on your landing page:

```ts
import posthog from "posthog-js";
import { almanacBootstrap, captureClickId, initAlmanac } from "@almanac/web";

const clickId = captureClickId();                       // recover the edge click_id
posthog.init(KEY, { bootstrap: almanacBootstrap(clickId) }); // anon distinct_id = click_id
const almanac = initAlmanac(posthog, { clickId });
// on signup:
almanac.identify(userId);                               // merges the click into the user
```

To run it in a browser, serve `index.html` with any bundler (e.g. `bunx vite`)
and open it with `?almanac_cid=<uuid>` to simulate an inbound click. Set your real
PostHog key in `src/main.ts` first.
