// SPDX-License-Identifier: MIT
import Foundation

/// SKAdNetwork conversion-value mapping (SPEC §3/§10, iOS App Store = aggregate-only).
///
/// iOS attribution is **aggregate-only** — never a user-level join. Almanac's role on
/// iOS is to map first revenue to a coarse/fine SKAN conversion value; the actual
/// `SKAdNetwork.updatePostbackConversionValue` call lives in `SKANReporter` (iOS-only).
/// This mapping is pure + cross-platform so it is unit-tested off-device.
public enum SKAN {
    /// SKAN 4 coarse conversion value.
    public enum Coarse: String, Sendable {
        case low, medium, high
    }

    /// SKAN fine conversion value range (6 bits).
    public static let fineRange = 0...63

    /// Map revenue (major units) to a fine value: the count of ascending `tiers`
    /// thresholds met, capped to 0...63. tiers `[10, 50, 100]` → 0/1/2/3 buckets.
    public static func fineValue(revenueMajor: Double, tiers: [Double]) -> Int {
        let sorted = tiers.sorted()
        var value = 0
        for threshold in sorted where revenueMajor >= threshold {
            value += 1
        }
        return min(value, fineRange.upperBound)
    }

    /// Map revenue (major units) to a coarse bucket. `low`/`high` are the thresholds.
    public static func coarse(
        revenueMajor: Double,
        low: Double,
        high: Double
    ) -> Coarse {
        if revenueMajor < low { return .low }
        if revenueMajor < high { return .medium }
        return .high
    }
}
