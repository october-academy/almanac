// SPDX-License-Identifier: MIT
package com.octoberacademy.almanac

import java.time.Instant

/** The analytics surface Almanac forwards to (a posthog-android adapter in prod). */
interface AlmanacAnalytics {
    fun identify(userId: String, properties: Map<String, String>)
    fun capture(event: String, properties: Map<String, String>)
}

/** Fire-and-forget HTTP transport for the `$identify` POST (injected for testing). */
interface AlmanacTransport {
    fun post(url: String, body: String)
}

/** Persists the recovered click_id so first-launch recovery runs once. */
interface ClickIdStore {
    fun load(): String?
    fun save(clickId: String)
}

/**
 * The Almanac Android SDK facade (SPEC §10). On first launch it recovers the click_id
 * the Play Install Referrer carried in, caches it, and — at in-app `identify(userId)`
 * — closes the deterministic join via the exact
 * `$identify { distinct_id: user_id, $anon_distinct_id: click_id }`. Attach
 * `checkoutMetadata()` to a checkout so the payment webhook joins back server-side.
 *
 * This class is pure JVM (no Android types) so it is unit-tested; the Install Referrer
 * + SharedPreferences + HTTP + posthog plumbing live in `AndroidIntegration`.
 */
class Almanac(
    private val apiKey: String,
    private val store: ClickIdStore,
    private val transport: AlmanacTransport,
    private var analytics: AlmanacAnalytics? = null,
    private val region: IdentifyEvent.Region = IdentifyEvent.Region.US,
    private val clock: () -> String = { Instant.now().toString() },
) {
    var clickId: String? = store.load()
        private set

    fun setAnalytics(analytics: AlmanacAnalytics) {
        this.analytics = analytics
    }

    /** Recover + cache the click_id from a Play referrer string (idempotent). */
    fun recoverFrom(referrer: String?): String? {
        if (clickId != null) return clickId
        val cid = InstallReferrerParser.clickId(referrer)
        if (cid != null) {
            clickId = cid
            store.save(cid)
        }
        return clickId
    }

    /** Close the join: fire the authoritative `$identify` + align the SDK session. */
    fun identify(userId: String) {
        analytics?.identify(
            userId,
            clickId?.let { mapOf("click_id" to it) } ?: emptyMap(),
        )
        val cid = clickId ?: return
        transport.post(region.ingestUrl, IdentifyEvent.body(apiKey, userId, cid, clock()))
    }

    fun capture(event: String, properties: Map<String, String> = emptyMap()) {
        analytics?.capture(event, properties)
    }

    /** Metadata to attach to a checkout so the payment joins back to the click. */
    fun checkoutMetadata(): Map<String, String> =
        clickId?.let { mapOf("click_id" to it) } ?: emptyMap()
}
