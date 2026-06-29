# almanac-swift

The **web→native macOS handoff** for [Almanac](https://github.com/october-academy/almanac) —
recover the `click_id` on first launch and close the deterministic attribution join
at in-app `identify`. macOS + iOS, MIT, wraps [posthog-ios](https://github.com/PostHog/posthog-ios).

> Part of Almanac v0.2. A directly-distributed `.dmg`/`.exe` has **no OS install
> referrer**, so the only deterministic bridge is the download **wrapper** recovered
> on first launch — never fingerprinting (see Almanac SPEC §10).

## How it works

1. The web mints a `click_id` (UUID) and embeds it in the download **filename**
   (`Almanac-<click_id>.dmg`) and the download **URL**.
2. On **first launch** the SDK recovers it, in order of trust:
   - the installer **filename** in `~/Downloads`,
   - the installer's **where-from** xattr (`kMDItemWhereFroms`),
   - the LaunchServices **QuarantineEventsV2** DB (persists after the xattr is gone).
3. At in-app `identify(userId:)` the SDK fires the authoritative
   `$identify { distinct_id: user_id, $anon_distinct_id: click_id }`, merging the
   anonymous click into the user. Attach `checkoutMetadata()` to a Polar checkout so
   the payment webhook joins the conversion back to the originating click server-side.

The same notarized binary ships to every user — only the wrapper differs, so there
is **no per-download re-signing** (xattrs aren't part of the bundle signature).

## Install (Swift Package Manager)

```swift
.package(url: "https://github.com/october-academy/almanac-swift.git", from: "0.2.0")
```

Add the `Almanac` product (it pulls in `AlmanacCore` + posthog-ios). For a
dependency-free build (e.g. your own analytics), depend on `AlmanacCore` alone.

## Usage

```swift
import Almanac

let config = AlmanacConfig(
    posthogApiKey: "phc_xxx",
    region: .us,
    appNamePrefix: "Almanac"   // matches Almanac-<click_id>.dmg
)
// First launch: recover + cache the click_id.
Almanac.shared.start(config: config, analytics: PostHogSink(apiKey: "phc_xxx"))

// When the user signs up / logs in inside the app — closes the join.
Almanac.shared.identify(userId: currentUser.id)

// Attach to a Polar checkout so the payment joins back to the click.
let metadata = Almanac.shared.checkoutMetadata()   // ["click_id": "<uuid>"]
```

## Determinism is best-effort

Recovery degrades on `.app`-only reads (where-from is lost on extraction — read the
`.dmg`, never the running bundle), Safari 17+ query-param stripping, curl/Homebrew
Cask (no xattr/quarantine), a deleted `.dmg`, and `xattr -c`. When the signal is
gone, fall back to a first-run pairing code or an in-app "how did you hear?" — never
probabilistic fingerprinting.

## Testing

`swift test` — `AlmanacCore` (recovery + `$identify` builder) is dependency-free and
fully unit-tested; `Almanac` facade tests inject fakes (no network, no posthog-ios).

MIT licensed.
