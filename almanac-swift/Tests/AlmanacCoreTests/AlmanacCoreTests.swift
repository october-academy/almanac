// SPDX-License-Identifier: MIT
import Foundation
import XCTest

@testable import AlmanacCore

private let UUID_A = "550e8400-e29b-41d4-a716-446655440000"
private let UUID_B = "11111111-1111-4111-8111-111111111111"

final class ClickIDTests: XCTestCase {
    func testValidAndSafe() {
        XCTAssertTrue(ClickID.isValid(UUID_A))
        XCTAssertTrue(ClickID.isSafe(UUID_A))
        XCTAssertFalse(ClickID.isValid("not-a-uuid"))
        XCTAssertFalse(ClickID.isValid("guest"))
    }

    func testBlocklistMirrorsTheTSSource() {
        // A value PostHog treats as anonymous must never pass, even if shaped oddly.
        XCTAssertTrue(ClickID.isBlocked("anonymous"))
        XCTAssertTrue(ClickID.isBlocked("  GUEST "))
        XCTAssertTrue(ClickID.isBlocked("user_id"))
        XCTAssertFalse(ClickID.isBlocked(UUID_A))
    }

    func testCoerceTrimsAndRejects() {
        XCTAssertEqual(ClickID.coerce("  \(UUID_A) "), UUID_A)
        XCTAssertNil(ClickID.coerce("guest"))
        XCTAssertNil(ClickID.coerce(nil))
        XCTAssertNil(ClickID.coerce(""))
    }

    func testFirstSafeEmbedded() {
        XCTAssertEqual(
            ClickID.firstSafeEmbedded(in: "Almanac-\(UUID_A).dmg"), UUID_A)
        XCTAssertNil(ClickID.firstSafeEmbedded(in: "Almanac-installer.dmg"))
    }
}

final class WhereFromTests: XCTestCase {
    private func plist(_ urls: [String]) -> Data {
        try! PropertyListSerialization.data(
            fromPropertyList: urls, format: .binary, options: 0)
    }

    func testUrlsFromBinaryPlist() {
        let data = plist(["https://a.com", "https://b.com"])
        XCTAssertEqual(WhereFrom.urls(fromPlist: data), ["https://a.com", "https://b.com"])
    }

    func testClickIDFromQueryParam() {
        let url = "https://go.example.com/launch?utm_source=x&almanac_cid=\(UUID_A)"
        XCTAssertEqual(WhereFrom.clickID(fromURL: url), UUID_A)
    }

    func testClickIDFromPlistPrefersAValidURL() {
        let data = plist([
            "https://ref.example.com/",
            "https://go.example.com/d?almanac_cid=\(UUID_B)",
        ])
        XCTAssertEqual(WhereFrom.clickID(fromPlist: data), UUID_B)
    }

    func testRejectsBlockedParamValue() {
        let url = "https://go.example.com/launch?almanac_cid=guest"
        XCTAssertNil(WhereFrom.clickID(fromURL: url))
    }
}

// MARK: - Recovery fakes

private struct FakeDownloads: DownloadsScanning {
    var names: [String]
    var whereFrom: [String: Data] = [:]
    func itemNames() -> [String] { names }
    func whereFromData(forItemNamed name: String) -> Data? { whereFrom[name] }
}

private struct FakeQuarantine: QuarantineReading {
    var urls: [String]
    func originURLs() -> [String] { urls }
}

final class RecoveryTests: XCTestCase {
    private func plist(_ urls: [String]) -> Data {
        try! PropertyListSerialization.data(
            fromPropertyList: urls, format: .binary, options: 0)
    }
    private let config = RecoveryConfig(appNamePrefix: "Almanac")

    func testFilenameRecoveryWins() {
        let r = ClickIDRecovery.recover(
            config: config,
            downloads: FakeDownloads(names: ["Almanac-\(UUID_A).dmg"]),
            quarantine: FakeQuarantine(urls: [])
        )
        XCTAssertEqual(r?.clickID, UUID_A)
        XCTAssertEqual(r?.source, .filename)
    }

    func testExplicitTokenInFilename() {
        XCTAssertEqual(
            ClickIDRecovery.clickID(fromFilename: "Setup_almanac_cid=\(UUID_B).pkg"),
            UUID_B)
    }

    func testWhereFromUsedWhenFilenameHasNoToken() {
        let downloads = FakeDownloads(
            names: ["Almanac-installer.dmg"],
            whereFrom: [
                "Almanac-installer.dmg": plist([
                    "https://go.example.com/d?almanac_cid=\(UUID_A)"
                ])
            ]
        )
        let r = ClickIDRecovery.recover(
            config: config, downloads: downloads, quarantine: FakeQuarantine(urls: []))
        XCTAssertEqual(r?.clickID, UUID_A)
        XCTAssertEqual(r?.source, .whereFrom)
    }

    func testQuarantineFallback() {
        let r = ClickIDRecovery.recover(
            config: config,
            downloads: FakeDownloads(names: ["Almanac-installer.dmg"]),
            quarantine: FakeQuarantine(urls: [
                "https://go.example.com/d?almanac_cid=\(UUID_B)"
            ])
        )
        XCTAssertEqual(r?.clickID, UUID_B)
        XCTAssertEqual(r?.source, .quarantine)
    }

    func testNonInstallerFilesIgnored() {
        // A .app (extracted) must NOT be read — only the installer in Downloads.
        let downloads = FakeDownloads(names: ["Almanac.app", "Other-\(UUID_A).dmg"])
        let r = ClickIDRecovery.recover(
            config: config, downloads: downloads, quarantine: FakeQuarantine(urls: []))
        XCTAssertNil(r)  // Almanac.app isn't an installer; Other-*.dmg fails the prefix
    }

    func testNothingFound() {
        let r = ClickIDRecovery.recover(
            config: config,
            downloads: FakeDownloads(names: []),
            quarantine: FakeQuarantine(urls: []))
        XCTAssertNil(r)
    }
}

final class SKANTests: XCTestCase {
    func testFineValueBuckets() {
        let tiers = [10.0, 50.0, 100.0]
        XCTAssertEqual(SKAN.fineValue(revenueMajor: 0, tiers: tiers), 0)
        XCTAssertEqual(SKAN.fineValue(revenueMajor: 10, tiers: tiers), 1)
        XCTAssertEqual(SKAN.fineValue(revenueMajor: 60, tiers: tiers), 2)
        XCTAssertEqual(SKAN.fineValue(revenueMajor: 100, tiers: tiers), 3)
    }

    func testFineValueCappedAt63() {
        let tiers = Array(stride(from: 1.0, through: 100.0, by: 1.0))  // 100 tiers
        XCTAssertEqual(SKAN.fineValue(revenueMajor: 1000, tiers: tiers), 63)
    }

    func testCoarseBuckets() {
        XCTAssertEqual(SKAN.coarse(revenueMajor: 1, low: 5, high: 50), .low)
        XCTAssertEqual(SKAN.coarse(revenueMajor: 10, low: 5, high: 50), .medium)
        XCTAssertEqual(SKAN.coarse(revenueMajor: 100, low: 5, high: 50), .high)
    }
}

final class IdentifyEventTests: XCTestCase {
    func testPayloadShape() {
        let p = IdentifyEvent.payload(
            apiKey: "phc_x", userId: "user_42", clickID: UUID_A, timestamp: "T")
        XCTAssertEqual(p["event"] as? String, "$identify")
        XCTAssertEqual(p["distinct_id"] as? String, "user_42")
        XCTAssertEqual(p["api_key"] as? String, "phc_x")
        let props = p["properties"] as? [String: Any]
        XCTAssertEqual(props?["$anon_distinct_id"] as? String, UUID_A)
    }

    func testBodyIsValidJSON() throws {
        let data = try IdentifyEvent.body(
            apiKey: "phc_x", userId: "u", clickID: UUID_A, timestamp: "T")
        let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        XCTAssertEqual(obj?["event"] as? String, "$identify")
        let props = obj?["properties"] as? [String: Any]
        XCTAssertEqual(props?["$anon_distinct_id"] as? String, UUID_A)
    }

    func testRegionURLs() {
        XCTAssertEqual(IdentifyEvent.Region.us.ingestURL, "https://us.i.posthog.com/i/v0/e/")
        XCTAssertEqual(IdentifyEvent.Region.eu.ingestURL, "https://eu.i.posthog.com/i/v0/e/")
    }
}
