// SPDX-License-Identifier: MIT
import Foundation

/// Builders for the PostHog `$identify` that closes the deterministic join — the
/// Swift mirror of `@almanac/core`'s `buildIdentifyEvent`. Fires
/// `$identify { distinct_id: user_id, $anon_distinct_id: click_id }`, merging the
/// anonymous click person (recovered click_id) into the identified user. Server-side
/// identify does NOT auto-infer the anon session, so `$anon_distinct_id` is explicit.
public enum IdentifyEvent {
    /// PostHog ingest regions.
    public enum Region: String, Sendable {
        case us, eu
        public var ingestURL: String {
            switch self {
            case .eu: return "https://eu.i.posthog.com/i/v0/e/"
            case .us: return "https://us.i.posthog.com/i/v0/e/"
            }
        }
    }

    /// The `$identify` payload as a JSON-serializable dictionary.
    public static func payload(
        apiKey: String,
        userId: String,
        clickID: String,
        timestamp: String? = nil
    ) -> [String: Any] {
        return [
            "api_key": apiKey,
            "event": "$identify",
            "distinct_id": userId,
            "properties": [
                "$anon_distinct_id": clickID
            ],
            "timestamp": timestamp ?? ISO8601DateFormatter().string(from: Date()),
        ]
    }

    /// The `$identify` payload encoded as request body bytes.
    public static func body(
        apiKey: String,
        userId: String,
        clickID: String,
        timestamp: String? = nil
    ) throws -> Data {
        try JSONSerialization.data(
            withJSONObject: payload(
                apiKey: apiKey,
                userId: userId,
                clickID: clickID,
                timestamp: timestamp
            ),
            options: [.sortedKeys]
        )
    }
}
