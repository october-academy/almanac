// SPDX-License-Identifier: MIT
package com.octoberacademy.almanac

import android.content.Context
import com.android.installreferrer.api.InstallReferrerClient
import com.android.installreferrer.api.InstallReferrerStateListener
import com.posthog.PostHog
import com.posthog.android.PostHogAndroid
import com.posthog.android.PostHogAndroidConfig
import java.net.HttpURLConnection
import java.net.URL

/** SharedPreferences-backed click_id cache. */
class SharedPrefsClickIdStore(context: Context) : ClickIdStore {
    private val prefs =
        context.getSharedPreferences("almanac", Context.MODE_PRIVATE)

    override fun load(): String? = prefs.getString("click_id", null)
    override fun save(clickId: String) {
        prefs.edit().putString("click_id", clickId).apply()
    }
}

/** HttpURLConnection fire-and-forget transport for the `$identify` POST. */
class HttpTransport : AlmanacTransport {
    override fun post(url: String, body: String) {
        Thread {
            try {
                val conn = URL(url).openConnection() as HttpURLConnection
                conn.requestMethod = "POST"
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                conn.responseCode // force the request to flush
                conn.disconnect()
            } catch (_: Exception) {
                // fire-and-forget; the D1 ledger + payment connector remain the
                // authoritative join, so a dropped $identify is non-fatal.
            }
        }.start()
    }
}

/** posthog-android adapter (SPEC §4 "wraps posthog-android"). */
class PostHogSink(context: Context, apiKey: String, host: String = "https://us.i.posthog.com") :
    AlmanacAnalytics {
    init {
        PostHogAndroid.setup(context, PostHogAndroidConfig(apiKey = apiKey, host = host))
    }

    override fun identify(userId: String, properties: Map<String, String>) {
        PostHog.identify(userId, userProperties = properties)
    }

    override fun capture(event: String, properties: Map<String, String>) {
        PostHog.capture(event, properties = properties)
    }
}

/**
 * Connect to the Play Install Referrer, recover the click_id into `almanac`, and
 * disconnect. `onDone` receives the recovered click_id (or null). Call once on first
 * launch. Play Store installs only — sideloads/other stores carry no referrer.
 */
fun connectAndRecover(
    context: Context,
    almanac: Almanac,
    onDone: (String?) -> Unit = {},
) {
    val client = InstallReferrerClient.newBuilder(context).build()
    client.startConnection(object : InstallReferrerStateListener {
        override fun onInstallReferrerSetupFinished(responseCode: Int) {
            try {
                if (responseCode == InstallReferrerClient.InstallReferrerResponse.OK) {
                    val referrer = client.installReferrer.installReferrer
                    onDone(almanac.recoverFrom(referrer))
                } else {
                    onDone(null)
                }
            } catch (_: Exception) {
                onDone(null)
            } finally {
                client.endConnection()
            }
        }

        override fun onInstallReferrerServiceDisconnected() {}
    })
}
