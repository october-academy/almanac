// SPDX-License-Identifier: MIT
import AlmanacCore
import Foundation
import PostHog

/// posthog-ios adapter (SPEC §4 "wraps posthog-ios"). Sets up the PostHog SDK and
/// forwards identify/capture to it. Almanac itself still sends the authoritative
/// `$identify` (exact `$anon_distinct_id` = click_id) over HTTP; this keeps the
/// SDK's own session + person properties aligned and powers ordinary analytics.
public struct PostHogSink: AlmanacAnalytics {
    public init(apiKey: String, host: String = "https://us.i.posthog.com") {
        let config = PostHogConfig(apiKey: apiKey, host: host)
        PostHogSDK.shared.setup(config)
    }

    public func identify(userId: String, properties: [String: String]) {
        PostHogSDK.shared.identify(userId, userProperties: properties)
    }

    public func capture(_ event: String, properties: [String: String]) {
        PostHogSDK.shared.capture(event, properties: properties)
    }
}
