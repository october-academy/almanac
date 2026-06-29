// SPDX-License-Identifier: MIT
import AlmanacCore
import Foundation
import XCTest

@testable import Almanac

private let UUID_A = "550e8400-e29b-41d4-a716-446655440000"

private final class FakeStore: ClickIDStore {
    var value: String?
    func load() -> String? { value }
    func save(_ clickID: String) { value = clickID }
}

private final class FakeTransport: IdentifyTransport {
    var posts: [(url: String, body: Data)] = []
    func post(urlString: String, body: Data) {
        posts.append((urlString, body))
    }
}

private final class FakeAnalytics: AlmanacAnalytics {
    var identifies: [(userId: String, properties: [String: String])] = []
    var captures: [(event: String, properties: [String: String])] = []
    func identify(userId: String, properties: [String: String]) {
        identifies.append((userId, properties))
    }
    func capture(_ event: String, properties: [String: String]) {
        captures.append((event, properties))
    }
}

private struct FakeDownloads: DownloadsScanning {
    var names: [String]
    func itemNames() -> [String] { names }
    func whereFromData(forItemNamed name: String) -> Data? { nil }
}

private struct FakeQuarantine: QuarantineReading {
    func originURLs() -> [String] { [] }
}

final class AlmanacFacadeTests: XCTestCase {
    private func makeSDK() -> (Almanac, FakeStore, FakeTransport, FakeAnalytics) {
        let store = FakeStore()
        let transport = FakeTransport()
        let analytics = FakeAnalytics()
        let sdk = Almanac(store: store, transport: transport, analytics: analytics)
        return (sdk, store, transport, analytics)
    }

    private let config = AlmanacConfig(
        posthogApiKey: "phc_test", region: .us, appNamePrefix: "Almanac")

    func testStartRecoversFromDownloadFilenameAndCaches() {
        let (sdk, store, _, _) = makeSDK()
        let recovered = sdk.start(
            config: config,
            downloads: FakeDownloads(names: ["Almanac-\(UUID_A).dmg"]),
            quarantine: FakeQuarantine()
        )
        XCTAssertEqual(recovered, UUID_A)
        XCTAssertEqual(sdk.clickID, UUID_A)
        XCTAssertEqual(store.value, UUID_A)  // cached for next launch
    }

    func testStartUsesCacheAndSkipsRecovery() {
        let (sdk, store, _, _) = makeSDK()
        store.value = UUID_A
        let recovered = sdk.start(
            config: config,
            downloads: FakeDownloads(names: ["Almanac-ignored.dmg"]),
            quarantine: FakeQuarantine()
        )
        XCTAssertEqual(recovered, UUID_A)
    }

    func testIdentifyClosesTheJoin() throws {
        let (sdk, _, transport, analytics) = makeSDK()
        _ = sdk.start(
            config: config,
            downloads: FakeDownloads(names: ["Almanac-\(UUID_A).dmg"]),
            quarantine: FakeQuarantine()
        )
        sdk.identify(userId: "user_42")

        // The authoritative $identify is POSTed with anon = click_id.
        XCTAssertEqual(transport.posts.count, 1)
        XCTAssertEqual(transport.posts[0].url, "https://us.i.posthog.com/i/v0/e/")
        let body =
            try JSONSerialization.jsonObject(with: transport.posts[0].body)
            as? [String: Any]
        XCTAssertEqual(body?["event"] as? String, "$identify")
        XCTAssertEqual(body?["distinct_id"] as? String, "user_42")
        let props = body?["properties"] as? [String: Any]
        XCTAssertEqual(props?["$anon_distinct_id"] as? String, UUID_A)

        // The SDK session is aligned with the click_id person property.
        XCTAssertEqual(analytics.identifies.count, 1)
        XCTAssertEqual(analytics.identifies[0].properties["click_id"], UUID_A)
    }

    func testIdentifyWithoutClickIDStillIdentifiesButDoesNotPost() {
        let (sdk, _, transport, analytics) = makeSDK()
        _ = sdk.start(
            config: config,
            downloads: FakeDownloads(names: []),  // nothing to recover
            quarantine: FakeQuarantine()
        )
        sdk.identify(userId: "user_42")
        XCTAssertEqual(transport.posts.count, 0)  // no join to close
        XCTAssertEqual(analytics.identifies.count, 1)  // user still identified
        XCTAssertEqual(analytics.identifies[0].properties, [:])
    }

    func testCheckoutMetadataCarriesClickID() {
        let (sdk, _, _, _) = makeSDK()
        _ = sdk.start(
            config: config,
            downloads: FakeDownloads(names: ["Almanac-\(UUID_A).dmg"]),
            quarantine: FakeQuarantine()
        )
        XCTAssertEqual(sdk.checkoutMetadata(), ["click_id": UUID_A])
    }
}
