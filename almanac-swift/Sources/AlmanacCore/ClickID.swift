// SPDX-License-Identifier: MIT
import Foundation

/// click_id validation — the Swift mirror of `@almanac/core`'s `click-id.ts`.
///
/// A click_id is a UUID used as BOTH the D1 join key AND the PostHog anonymous
/// `distinct_id`. For the signup/payment merge to be reliable it must be a value
/// PostHog never silently drops or treats as anonymous, hence the UUID requirement
/// plus the blocklist guard (kept byte-for-byte in sync with the TS SSOT).
public enum ClickID {
    /// The query-param + cookie name Almanac uses to carry click_id across boundaries.
    public static let param = "almanac_cid"

    /// distinct_id values PostHog ignores / treats as anonymous. Compared
    /// case-insensitively after trimming. Mirror of `BLOCKED_DISTINCT_IDS`.
    public static let blocked: Set<String> = [
        "", "0", "anonymous", "anon", "none", "null", "undefined", "nan",
        "guest", "distinct_id", "distinctid", "id", "uid", "user_id", "userid",
        "email", "[object object]", "true", "false",
    ]

    /// RFC-4122 UUID shape (any version/variant). We accept recovered ids.
    private static let uuidPattern =
        "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}"

    private static let anchoredUUID = try! NSRegularExpression(
        pattern: "^\(uuidPattern)$", options: [.caseInsensitive]
    )
    /// Non-anchored — used to pull a UUID substring out of a filename/URL.
    private static let embeddedUUID = try! NSRegularExpression(
        pattern: uuidPattern, options: [.caseInsensitive]
    )

    /// True when `value` is a syntactically valid UUID string.
    public static func isValid(_ value: String) -> Bool {
        let range = NSRange(value.startIndex..., in: value)
        return anchoredUUID.firstMatch(in: value, range: range) != nil
    }

    /// True when `value` is on the PostHog-blocked distinct_id list.
    public static func isBlocked(_ value: String) -> Bool {
        blocked.contains(value.trimmingCharacters(in: .whitespaces).lowercased())
    }

    /// Safe to send to PostHog iff a real UUID and not on the blocklist.
    public static func isSafe(_ value: String) -> Bool {
        isValid(value) && !isBlocked(value)
    }

    /// Normalize a candidate (filename token / URL param) to a safe UUID, or nil.
    public static func coerce(_ value: String?) -> String? {
        guard let trimmed = value?.trimmingCharacters(in: .whitespaces),
            isSafe(trimmed)
        else { return nil }
        return trimmed
    }

    /// First embedded UUID substring that is safe, or nil. Used to lift a click_id
    /// out of `Almanac-<uuid>.dmg` or a where-from URL fragment.
    public static func firstSafeEmbedded(in haystack: String) -> String? {
        let range = NSRange(haystack.startIndex..., in: haystack)
        for match in embeddedUUID.matches(in: haystack, range: range) {
            guard let r = Range(match.range, in: haystack) else { continue }
            let candidate = String(haystack[r])
            if isSafe(candidate) { return candidate }
        }
        return nil
    }
}
