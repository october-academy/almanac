// SPDX-License-Identifier: MIT
import Foundation

/// The analytics surface Almanac forwards to (a posthog-ios adapter in production,
/// a fake in tests). Almanac sends the authoritative `$identify` itself (exact
/// `$anon_distinct_id` semantics, SPEC §5); this protocol covers the SDK-side
/// session alignment + ordinary event capture.
public protocol AlmanacAnalytics {
    func identify(userId: String, properties: [String: String])
    func capture(_ event: String, properties: [String: String])
}

/// Fire-and-forget HTTP transport for the `$identify` POST. Injected so the facade
/// is testable without hitting the network.
public protocol IdentifyTransport {
    func post(urlString: String, body: Data)
}

/// Persists the recovered click_id so first-launch recovery runs exactly once.
public protocol ClickIDStore {
    func load() -> String?
    func save(_ clickID: String)
}
