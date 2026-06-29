// SPDX-License-Identifier: MIT
import AlmanacCore
import Foundation

/// Real Downloads scanner: lists the Downloads directory and reads each item's
/// `com.apple.metadata:kMDItemWhereFroms` extended attribute via `getxattr`.
public struct DefaultDownloads: DownloadsScanning {
    private let directory: URL
    private let fileManager: FileManager
    private static let whereFromKey = "com.apple.metadata:kMDItemWhereFroms"

    public init(directory: URL? = nil, fileManager: FileManager = .default) {
        self.directory =
            directory
            ?? fileManager.urls(for: .downloadsDirectory, in: .userDomainMask)
                .first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent(
                "Downloads")
        self.fileManager = fileManager
    }

    public func itemNames() -> [String] {
        (try? fileManager.contentsOfDirectory(atPath: directory.path)) ?? []
    }

    public func whereFromData(forItemNamed name: String) -> Data? {
        let path = directory.appendingPathComponent(name).path
        return Self.xattr(Self.whereFromKey, at: path)
    }

    /// Read an extended attribute as raw bytes (nil when absent).
    static func xattr(_ name: String, at path: String) -> Data? {
        let size = getxattr(path, name, nil, 0, 0, 0)
        guard size > 0 else { return nil }
        var buffer = Data(count: size)
        let read = buffer.withUnsafeMutableBytes { raw -> Int in
            getxattr(path, name, raw.baseAddress, size, 0, 0)
        }
        guard read >= 0 else { return nil }
        return buffer.prefix(read)
    }
}
