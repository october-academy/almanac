// SPDX-License-Identifier: MIT
package com.octoberacademy.almanac

import java.net.URLDecoder

/**
 * Parse the Google Play Install Referrer (SPEC §10, Android). On a Play install the
 * referrer string is a URL-encoded query (e.g. `utm_source=x&click_id=<uuid>`) that
 * carries the click_id minted at click time. Pure (no Android types) so it is
 * JVM-unit-tested; the `InstallReferrerClient` plumbing lives in `Almanac`.
 */
object InstallReferrerParser {
    /** Keys the click_id may arrive under, in priority order (mirror of the connectors). */
    val CLICK_ID_KEYS = listOf("click_id", ClickId.PARAM, "reference_id")

    /** Decode a Play referrer query string into a key→value map. */
    fun parse(referrer: String?): Map<String, String> {
        if (referrer.isNullOrBlank()) return emptyMap()
        val out = LinkedHashMap<String, String>()
        for (pair in referrer.split("&")) {
            val eq = pair.indexOf('=')
            if (eq <= 0) continue
            val key = decode(pair.substring(0, eq))
            val value = decode(pair.substring(eq + 1))
            if (key.isNotEmpty()) out[key] = value
        }
        return out
    }

    /** Extract a safe click_id from the referrer (priority keys, else embedded UUID). */
    fun clickId(referrer: String?): String? {
        val params = parse(referrer)
        for (key in CLICK_ID_KEYS) {
            val safe = ClickId.coerce(params[key])
            if (safe != null) return safe
        }
        return referrer?.let { ClickId.firstSafeEmbedded(it) }
    }

    private fun decode(value: String): String =
        try {
            URLDecoder.decode(value, "UTF-8")
        } catch (_: IllegalArgumentException) {
            value
        }
}
