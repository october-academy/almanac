// SPDX-License-Identifier: MIT
package com.octoberacademy.almanac

/**
 * click_id validation — the Kotlin mirror of `@almanac/core`'s `click-id.ts` (and the
 * Swift `ClickID`). A click_id is a UUID used as BOTH the D1 join key AND the PostHog
 * anonymous `distinct_id`; the UUID requirement + blocklist guard keep PostHog from
 * silently dropping it. Kept in sync with the TS SSOT.
 */
object ClickId {
    /** The query-param name Almanac uses to carry click_id (also `client_reference_id`). */
    const val PARAM = "almanac_cid"

    /** distinct_id values PostHog ignores / treats as anonymous (trim + lowercase compare). */
    val BLOCKED: Set<String> = setOf(
        "", "0", "anonymous", "anon", "none", "null", "undefined", "nan",
        "guest", "distinct_id", "distinctid", "id", "uid", "user_id", "userid",
        "email", "[object object]", "true", "false",
    )

    private val UUID = Regex(
        "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$",
        RegexOption.IGNORE_CASE,
    )
    private val EMBEDDED_UUID = Regex(
        "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}",
        RegexOption.IGNORE_CASE,
    )

    fun isValid(value: String): Boolean = UUID.matches(value)

    fun isBlocked(value: String): Boolean =
        BLOCKED.contains(value.trim().lowercase())

    fun isSafe(value: String): Boolean = isValid(value) && !isBlocked(value)

    /** Normalize a candidate to a safe UUID, or null. */
    fun coerce(value: String?): String? {
        val trimmed = value?.trim() ?: return null
        return if (isSafe(trimmed)) trimmed else null
    }

    /** First safe embedded UUID substring (e.g. inside a referrer fragment), or null. */
    fun firstSafeEmbedded(haystack: String): String? =
        EMBEDDED_UUID.findAll(haystack)
            .map { it.value }
            .firstOrNull { isSafe(it) }
}
