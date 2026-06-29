# almanac-android

The **Android (Play) surface** for [Almanac](https://github.com/october-academy/almanac) —
recover the `click_id` from the Play Install Referrer and close the deterministic
attribution join at in-app `identify`. MIT, wraps
[posthog-android](https://github.com/PostHog/posthog-android).

> Part of Almanac v1.0. Play Store installs carry a referrer; sideloads / other
> stores do not (documented honestly — best-effort, never fingerprinting).

## How it works

1. The web mints a `click_id` (UUID) and includes it in the Play Store URL's
   `referrer` (e.g. `https://play.google.com/store/apps/details?id=…&referrer=click_id%3D<uuid>`).
2. On **first launch** the SDK reads the Install Referrer and extracts the `click_id`
   (`click_id` / `almanac_cid` / `reference_id`, else an embedded UUID), caching it.
3. At in-app `identify(userId)` it fires the authoritative
   `$identify { distinct_id: user_id, $anon_distinct_id: click_id }`. Attach
   `checkoutMetadata()` to your checkout so the payment webhook joins back server-side.

## Usage

```kotlin
val almanac = Almanac(
    apiKey = "phc_xxx",
    store = SharedPrefsClickIdStore(context),
    transport = HttpTransport(),
    analytics = PostHogSink(context, "phc_xxx"),
)

// First launch — recover from the Play Install Referrer.
connectAndRecover(context, almanac)

// When the user signs up / logs in — closes the join.
almanac.identify(currentUser.id)

// Attach to a checkout so the payment joins back to the click.
val metadata = almanac.checkoutMetadata()   // {"click_id": "<uuid>"}
```

## Build & test

Requires the Android/Gradle toolchain (Android SDK + JDK 17):

```sh
./gradlew test          # JVM unit tests: ClickId, InstallReferrerParser,
                        # IdentifyEvent, Almanac facade
./gradlew assembleRelease
```

The pure logic (`ClickId`, `InstallReferrerParser`, `IdentifyEvent`, the `Almanac`
facade) is JVM-unit-tested and mirrors the cross-checked `@almanac/core` (TS) and
`almanac-swift` implementations. The Install Referrer / SharedPreferences / HTTP /
posthog-android plumbing requires a device/emulator + the Android SDK to exercise.

## Determinism is best-effort

The Install Referrer is present only for Play Store installs. Sideloads, other app
stores, and pre-install scenarios carry no referrer — fall back to a first-run
pairing code or an in-app "how did you hear?", never probabilistic fingerprinting.

MIT licensed.
