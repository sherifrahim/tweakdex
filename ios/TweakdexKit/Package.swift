// swift-tools-version:5.10
import PackageDescription

// The companion app's networking, auth and models, kept free of UIKit so `swift test` runs on macOS.
let package = Package(
    name: "TweakdexKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "TweakdexKit", targets: ["TweakdexKit"])],
    targets: [
        .target(name: "TweakdexKit"),
        .testTarget(name: "TweakdexKitTests", dependencies: ["TweakdexKit"]),
    ]
)
