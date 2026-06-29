// SPDX-License-Identifier: MIT
import Foundation

/// Parsing of the macOS "where from" provenance signal.
///
/// The browser records the originating download URL(s) in the
/// `com.apple.metadata:kMDItemWhereFroms` extended attribute — a binary plist
/// holding an array of strings (the download URL, sometimes a referrer). The same
/// URL is mirrored in the LaunchServices `QuarantineEventsV2` DB. Both carry the
/// `almanac_cid` query param we minted at click time (SPEC §10).
public enum WhereFrom {
    /// Decode the raw `kMDItemWhereFroms` plist payload into its URL strings.
    public static func urls(fromPlist data: Data) -> [String] {
        guard
            let plist = try? PropertyListSerialization.propertyList(
                from: data, options: [], format: nil
            )
        else { return [] }
        if let array = plist as? [Any] {
            return array.compactMap { $0 as? String }
        }
        if let single = plist as? String { return [single] }
        return []
    }

    /// Extract a safe click_id from a single URL's `almanac_cid` query param, or
    /// (fallback) any safe UUID embedded in the URL.
    public static func clickID(fromURL url: String) -> String? {
        if let components = URLComponents(string: url),
            let item = components.queryItems?.first(where: {
                $0.name == ClickID.param
            }),
            let value = item.value,
            let safe = ClickID.coerce(value)
        {
            return safe
        }
        return ClickID.firstSafeEmbedded(in: url)
    }

    /// First safe click_id found across a where-from plist's URLs, or nil.
    public static func clickID(fromPlist data: Data) -> String? {
        for url in urls(fromPlist: data) {
            if let cid = clickID(fromURL: url) { return cid }
        }
        return nil
    }
}
