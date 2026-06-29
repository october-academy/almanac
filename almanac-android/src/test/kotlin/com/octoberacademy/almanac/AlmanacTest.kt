// SPDX-License-Identifier: MIT
package com.octoberacademy.almanac

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val UUID_A = "550e8400-e29b-41d4-a716-446655440000"
private const val UUID_B = "11111111-1111-4111-8111-111111111111"

class ClickIdTest {
    @Test fun validAndSafe() {
        assertTrue(ClickId.isValid(UUID_A))
        assertTrue(ClickId.isSafe(UUID_A))
        assertFalse(ClickId.isValid("not-a-uuid"))
    }

    @Test fun blocklistMirrorsTheSsource() {
        assertTrue(ClickId.isBlocked("anonymous"))
        assertTrue(ClickId.isBlocked("  GUEST "))
        assertFalse(ClickId.isBlocked(UUID_A))
    }

    @Test fun coerceTrimsAndRejects() {
        assertEquals(UUID_A, ClickId.coerce("  $UUID_A "))
        assertNull(ClickId.coerce("guest"))
        assertNull(ClickId.coerce(null))
    }

    @Test fun firstSafeEmbedded() {
        assertEquals(UUID_A, ClickId.firstSafeEmbedded("Almanac-$UUID_A.apk"))
        assertNull(ClickId.firstSafeEmbedded("no-uuid-here"))
    }
}

class InstallReferrerParserTest {
    @Test fun parsesUrlEncodedReferrer() {
        val params = InstallReferrerParser.parse(
            "utm_source=newsletter&utm_campaign=spring%20sale&click_id=$UUID_A",
        )
        assertEquals("newsletter", params["utm_source"])
        assertEquals("spring sale", params["utm_campaign"]) // %20 decoded
        assertEquals(UUID_A, params["click_id"])
    }

    @Test fun clickIdFromPriorityKeys() {
        assertEquals(UUID_A, InstallReferrerParser.clickId("click_id=$UUID_A"))
        assertEquals(UUID_B, InstallReferrerParser.clickId("almanac_cid=$UUID_B"))
        assertEquals(UUID_A, InstallReferrerParser.clickId("reference_id=$UUID_A"))
    }

    @Test fun embeddedFallbackAndRejections() {
        assertEquals(UUID_A, InstallReferrerParser.clickId("x=Almanac-$UUID_A"))
        assertNull(InstallReferrerParser.clickId("click_id=guest"))
        assertNull(InstallReferrerParser.clickId(null))
        assertNull(InstallReferrerParser.clickId(""))
    }
}

class IdentifyEventTest {
    @Test fun bodyHasExactIdentifyShape() {
        val json = JSONObject(
            IdentifyEvent.body("phc_x", "user_42", UUID_A, "T"),
        )
        assertEquals("\$identify", json.getString("event"))
        assertEquals("user_42", json.getString("distinct_id"))
        assertEquals("phc_x", json.getString("api_key"))
        assertEquals(
            UUID_A,
            json.getJSONObject("properties").getString("\$anon_distinct_id"),
        )
    }
}

private class FakeStore : ClickIdStore {
    var value: String? = null
    override fun load(): String? = value
    override fun save(clickId: String) { value = clickId }
}

private class FakeTransport : AlmanacTransport {
    val posts = mutableListOf<Pair<String, String>>()
    override fun post(url: String, body: String) { posts.add(url to body) }
}

private class FakeAnalytics : AlmanacAnalytics {
    val identifies = mutableListOf<Pair<String, Map<String, String>>>()
    override fun identify(userId: String, properties: Map<String, String>) {
        identifies.add(userId to properties)
    }
    override fun capture(event: String, properties: Map<String, String>) {}
}

class AlmanacFacadeTest {
    private fun sdk(): Quadruple {
        val store = FakeStore()
        val transport = FakeTransport()
        val analytics = FakeAnalytics()
        val almanac = Almanac(
            apiKey = "phc_x",
            store = store,
            transport = transport,
            analytics = analytics,
            clock = { "T" },
        )
        return Quadruple(almanac, store, transport, analytics)
    }

    @Test fun recoverFromReferrerCaches() {
        val (almanac, store, _, _) = sdk()
        val cid = almanac.recoverFrom("click_id=$UUID_A")
        assertEquals(UUID_A, cid)
        assertEquals(UUID_A, almanac.clickId)
        assertEquals(UUID_A, store.value)
    }

    @Test fun identifyClosesTheJoin() {
        val (almanac, _, transport, analytics) = sdk()
        almanac.recoverFrom("click_id=$UUID_A")
        almanac.identify("user_42")

        assertEquals(1, transport.posts.size)
        assertEquals("https://us.i.posthog.com/i/v0/e/", transport.posts[0].first)
        val body = JSONObject(transport.posts[0].second)
        assertEquals("user_42", body.getString("distinct_id"))
        assertEquals(
            UUID_A,
            body.getJSONObject("properties").getString("\$anon_distinct_id"),
        )
        assertEquals(UUID_A, analytics.identifies[0].second["click_id"])
    }

    @Test fun identifyWithoutClickIdDoesNotPost() {
        val (almanac, _, transport, analytics) = sdk()
        almanac.recoverFrom(null) // nothing to recover
        almanac.identify("user_42")
        assertEquals(0, transport.posts.size)
        assertEquals(1, analytics.identifies.size) // user still identified
    }

    @Test fun checkoutMetadataCarriesClickId() {
        val (almanac, _, _, _) = sdk()
        almanac.recoverFrom("click_id=$UUID_A")
        assertEquals(mapOf("click_id" to UUID_A), almanac.checkoutMetadata())
    }
}

// Data classes auto-generate component1..N, so (a, b, c, d) destructuring works.
private data class Quadruple(
    val a: Almanac,
    val b: FakeStore,
    val c: FakeTransport,
    val d: FakeAnalytics,
)
