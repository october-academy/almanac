// SPDX-License-Identifier: MIT
import AlmanacCore
import Foundation

/// iOS SKAdNetwork postback reporter (SPEC §3 — App Store = aggregate-only). Maps
/// first revenue to a SKAN conversion value and updates the postback. Aggregate-only:
/// this NEVER produces a user-level join (that is documented honestly). Compiled only
/// on iOS; the value mapping (`SKAN`) is tested cross-platform in AlmanacCore.
#if os(iOS)
import StoreKit

public enum SKANReporter {
    /// Report first revenue as a SKAN postback update (iOS 16.1+, SKAN 4 coarse+fine).
    @available(iOS 16.1, *)
    public static func reportFirstRevenue(
        revenueMajor: Double,
        fineTiers: [Double] = [1, 5, 10, 25, 50, 100],
        coarseLow: Double = 5,
        coarseHigh: Double = 50
    ) async {
        let fine = SKAN.fineValue(revenueMajor: revenueMajor, tiers: fineTiers)
        let coarse: SKAdNetwork.CoarseConversionValue
        switch SKAN.coarse(revenueMajor: revenueMajor, low: coarseLow, high: coarseHigh) {
        case .low: coarse = .low
        case .medium: coarse = .medium
        case .high: coarse = .high
        }
        try? await SKAdNetwork.updatePostbackConversionValue(
            fine, coarseValue: coarse
        )
    }
}
#endif
