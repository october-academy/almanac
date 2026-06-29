// SPDX-License-Identifier: MIT
import AlmanacCore
import Foundation

/// Configuration for the Almanac macOS/iOS SDK.
public struct AlmanacConfig {
    public var posthogApiKey: String
    public var region: IdentifyEvent.Region
    /// Installer name prefix used to find the download (`<prefix>-<click_id>.dmg`).
    public var appNamePrefix: String

    public init(
        posthogApiKey: String,
        region: IdentifyEvent.Region = .us,
        appNamePrefix: String
    ) {
        self.posthogApiKey = posthogApiKey
        self.region = region
        self.appNamePrefix = appNamePrefix
    }
}

/// The Almanac SDK facade (SPEC §10). On first launch it recovers the click_id that
/// the web→native download wrapper carried in, caches it, and — at in-app
/// `identify(userId:)` — closes the deterministic join by firing the exact
/// `$identify { distinct_id: user_id, $anon_distinct_id: click_id }`. Attach
/// `checkoutMetadata()` to a Polar checkout so the conversion joins back server-side.
public final class Almanac {
    public static let shared = Almanac()

    private let store: ClickIDStore
    private let transport: IdentifyTransport
    private var analytics: AlmanacAnalytics?
    private var config: AlmanacConfig?

    /// The recovered click_id, or nil if recovery has not run / found nothing.
    public private(set) var clickID: String?

    public init(
        store: ClickIDStore = UserDefaultsClickIDStore(),
        transport: IdentifyTransport = URLSessionTransport(),
        analytics: AlmanacAnalytics? = nil
    ) {
        self.store = store
        self.transport = transport
        self.analytics = analytics
    }

    /// Configure + recover the click_id (idempotent). Pass a `recovery` override in
    /// tests; in production the defaults read ~/Downloads + the quarantine DB.
    @discardableResult
    public func start(
        config: AlmanacConfig,
        analytics: AlmanacAnalytics? = nil,
        downloads: DownloadsScanning? = nil,
        quarantine: QuarantineReading? = nil
    ) -> String? {
        self.config = config
        if let analytics { self.analytics = analytics }

        if let cached = store.load() {
            clickID = cached
            return cached
        }

        let recovered = ClickIDRecovery.recover(
            config: RecoveryConfig(appNamePrefix: config.appNamePrefix),
            downloads: downloads ?? DefaultDownloads(),
            quarantine: quarantine ?? DefaultQuarantine()
        )
        if let recovered {
            clickID = recovered.clickID
            store.save(recovered.clickID)
        }
        return clickID
    }

    /// Close the join: fire the authoritative `$identify` (anon = click_id) and align
    /// the SDK session. No-op for the join when there is no recovered click_id (the
    /// SDK still identifies the user for ordinary analytics).
    public func identify(userId: String) {
        analytics?.identify(
            userId: userId,
            properties: clickID.map { ["click_id": $0] } ?? [:]
        )
        guard let config, let clickID else { return }
        if let body = try? IdentifyEvent.body(
            apiKey: config.posthogApiKey,
            userId: userId,
            clickID: clickID
        ) {
            transport.post(urlString: config.region.ingestURL, body: body)
        }
    }

    public func capture(_ event: String, properties: [String: String] = [:]) {
        analytics?.capture(event, properties: properties)
    }

    /// Metadata to attach to a Polar checkout so the payment webhook joins back to
    /// the originating click (the connector reads `click_id` from `metadata`).
    public func checkoutMetadata() -> [String: String] {
        clickID.map { ["click_id": $0] } ?? [:]
    }
}

/// UserDefaults-backed click_id cache.
public struct UserDefaultsClickIDStore: ClickIDStore {
    private let key = "almanac.click_id"
    private let defaults: UserDefaults
    public init(defaults: UserDefaults = .standard) { self.defaults = defaults }
    public func load() -> String? { defaults.string(forKey: key) }
    public func save(_ clickID: String) { defaults.set(clickID, forKey: key) }
}

/// URLSession fire-and-forget transport for the `$identify` POST.
public struct URLSessionTransport: IdentifyTransport {
    private let session: URLSession
    public init(session: URLSession = .shared) { self.session = session }
    public func post(urlString: String, body: Data) {
        guard let url = URL(string: urlString) else { return }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        session.dataTask(with: request).resume()
    }
}
