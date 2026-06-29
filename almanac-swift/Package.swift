// swift-tools-version:5.9
// SPDX-License-Identifier: MIT
import PackageDescription

// almanac-swift — the web→native macOS handoff (SPEC §10). Recovers a click_id on
// first launch (Downloads filename + where-from xattr + quarantine DB), then closes
// the deterministic join at in-app identify. AlmanacCore is dependency-free (the
// gate-critical recovery + $identify builder); Almanac adds the posthog-ios wrapper.
let package = Package(
    name: "Almanac",
    platforms: [.macOS(.v13), .iOS(.v15)],
    products: [
        .library(name: "AlmanacCore", targets: ["AlmanacCore"]),
        .library(name: "Almanac", targets: ["Almanac"]),
    ],
    dependencies: [
        .package(url: "https://github.com/PostHog/posthog-ios.git", from: "3.0.0"),
    ],
    targets: [
        .target(name: "AlmanacCore"),
        .target(
            name: "Almanac",
            dependencies: [
                "AlmanacCore",
                .product(name: "PostHog", package: "posthog-ios"),
            ]
        ),
        .testTarget(name: "AlmanacCoreTests", dependencies: ["AlmanacCore"]),
        .testTarget(name: "AlmanacTests", dependencies: ["Almanac"]),
    ]
)
