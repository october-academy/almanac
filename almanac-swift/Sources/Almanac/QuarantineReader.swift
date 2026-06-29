// SPDX-License-Identifier: MIT
import AlmanacCore
import Foundation
import SQLite3

/// Real quarantine reader: queries the LaunchServices `QuarantineEventsV2` SQLite
/// DB for origin/data URLs, newest first. The row persists by quarantine UUID even
/// after the where-from xattr is stripped (SPEC §10), so this is the last-resort
/// signal. Read-only; failures degrade to an empty list (recovery falls through).
public struct DefaultQuarantine: QuarantineReading {
    private let dbPath: String

    public init(path: String? = nil) {
        self.dbPath =
            path
            ?? "\(NSHomeDirectory())/Library/Preferences/com.apple.LaunchServices.QuarantineEventsV2"
    }

    public func originURLs() -> [String] {
        var db: OpaquePointer?
        // Open read-only; the DB is owned by LaunchServices.
        guard
            sqlite3_open_v2(dbPath, &db, SQLITE_OPEN_READONLY, nil) == SQLITE_OK,
            let handle = db
        else {
            if db != nil { sqlite3_close(handle: db) }
            return []
        }
        defer { sqlite3_close(handle: db) }

        let sql = """
            SELECT LSQuarantineDataURLString, LSQuarantineOriginURLString
            FROM LSQuarantineEvent
            ORDER BY LSQuarantineTimeStamp DESC
            """
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(handle, sql, -1, &stmt, nil) == SQLITE_OK else {
            return []
        }
        defer { sqlite3_finalize(stmt) }

        var urls: [String] = []
        while sqlite3_step(stmt) == SQLITE_ROW {
            for column in 0..<2 {
                if let c = sqlite3_column_text(stmt, Int32(column)) {
                    urls.append(String(cString: c))
                }
            }
        }
        return urls
    }
}

/// Small shim so the `defer` close reads cleanly with an optional handle.
private func sqlite3_close(handle: OpaquePointer?) {
    if let handle { sqlite3_close(handle) }
}
