// SPDX-License-Identifier: MIT
import Foundation

/// Where a recovered click_id came from (useful for telemetry + debugging which
/// signal survived, since recovery is best-effort per SPEC §10).
public enum RecoverySource: String, Sendable {
    case filename
    case whereFrom
    case quarantine
}

public struct Recovered: Equatable, Sendable {
    public let clickID: String
    public let source: RecoverySource
    public init(clickID: String, source: RecoverySource) {
        self.clickID = clickID
        self.source = source
    }
}

/// Lists the user's Downloads and reads each item's where-from xattr. Injected so
/// recovery is testable without a real filesystem.
public protocol DownloadsScanning {
    /// File names (not full paths) currently in the Downloads directory.
    func itemNames() -> [String]
    /// Raw `com.apple.metadata:kMDItemWhereFroms` plist bytes for one item, or nil.
    func whereFromData(forItemNamed name: String) -> Data?
}

/// Reads origin URLs from the LaunchServices QuarantineEventsV2 DB, newest first.
public protocol QuarantineReading {
    func originURLs() -> [String]
}

public struct RecoveryConfig: Sendable {
    /// Installer name prefix to match, e.g. "Almanac" matches `Almanac-<cid>.dmg`.
    public var appNamePrefix: String
    /// Installer extensions to consider (lowercased, no dot).
    public var installerExtensions: [String]

    public init(
        appNamePrefix: String,
        installerExtensions: [String] = ["dmg", "pkg", "zip", "exe", "msi"]
    ) {
        self.appNamePrefix = appNamePrefix
        self.installerExtensions = installerExtensions
    }
}

/// The first-launch click_id recovery pipeline (SPEC §10). Best-effort, deterministic
/// once recovered; never probabilistic. Order of trust: download **filename**, then
/// the **where-from** xattr of the installer, then the **quarantine** DB.
public enum ClickIDRecovery {
    /// Lift a click_id out of a download filename: an explicit `almanac_cid=<uuid>`
    /// token wins, else any safe embedded UUID (e.g. `Almanac-<uuid>.dmg`).
    public static func clickID(fromFilename name: String) -> String? {
        if let token = explicitToken(in: name), let safe = ClickID.coerce(token) {
            return safe
        }
        return ClickID.firstSafeEmbedded(in: name)
    }

    /// Pull the value following `almanac_cid=` (filename or URL fragment), or nil.
    private static func explicitToken(in haystack: String) -> String? {
        let marker = "\(ClickID.param)="
        guard let r = haystack.range(of: marker) else { return nil }
        let rest = haystack[r.upperBound...]
        // Stop at the first separator a filename/URL might use.
        let separators = CharacterSet(charactersIn: "&?#./ \\\t")
        let token = rest.unicodeScalars.prefix { !separators.contains($0) }
        return token.isEmpty ? nil : String(String.UnicodeScalarView(token))
    }

    /// True when an item looks like this app's installer.
    static func isInstaller(_ name: String, config: RecoveryConfig) -> Bool {
        let lower = name.lowercased()
        guard lower.hasPrefix(config.appNamePrefix.lowercased()) else {
            return false
        }
        return config.installerExtensions.contains { lower.hasSuffix(".\($0)") }
    }

    /// Run the full pipeline. Returns the first safe click_id with its source.
    public static func recover(
        config: RecoveryConfig,
        downloads: DownloadsScanning,
        quarantine: QuarantineReading
    ) -> Recovered? {
        let installers = downloads.itemNames().filter {
            isInstaller($0, config: config)
        }

        // 1. Filenames (most reliable; survives extraction since we read the .dmg).
        for name in installers {
            if let cid = clickID(fromFilename: name) {
                return Recovered(clickID: cid, source: .filename)
            }
        }

        // 2. Where-from xattr of the installer (the .dmg, never the .app).
        for name in installers {
            if let data = downloads.whereFromData(forItemNamed: name),
                let cid = WhereFrom.clickID(fromPlist: data)
            {
                return Recovered(clickID: cid, source: .whereFrom)
            }
        }

        // 3. Quarantine DB (persists by quarantine UUID even after the xattr is gone).
        for url in quarantine.originURLs() {
            if let cid = WhereFrom.clickID(fromURL: url) {
                return Recovered(clickID: cid, source: .quarantine)
            }
        }

        return nil
    }
}
