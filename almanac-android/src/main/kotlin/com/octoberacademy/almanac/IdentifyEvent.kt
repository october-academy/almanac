// SPDX-License-Identifier: MIT
package com.octoberacademy.almanac

import org.json.JSONObject

/**
 * Builder for the PostHog `$identify` that closes the deterministic join — the Kotlin
 * mirror of `@almanac/core`'s `buildIdentifyEvent`. Fires
 * `$identify { distinct_id: user_id, $anon_distinct_id: click_id }`. Server/SDK
 * identify does NOT auto-infer the anon session, so `$anon_distinct_id` is explicit.
 */
object IdentifyEvent {
    enum class Region(val ingestUrl: String) {
        US("https://us.i.posthog.com/i/v0/e/"),
        EU("https://eu.i.posthog.com/i/v0/e/"),
    }

    /** The `$identify` body as a JSON string. */
    fun body(apiKey: String, userId: String, clickId: String, timestamp: String): String {
        val properties = JSONObject().put("\$anon_distinct_id", clickId)
        return JSONObject()
            .put("api_key", apiKey)
            .put("event", "\$identify")
            .put("distinct_id", userId)
            .put("properties", properties)
            .put("timestamp", timestamp)
            .toString()
    }
}
