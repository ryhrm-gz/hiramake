// swift-tools-version: 6.2
import PackageDescription

let package = Package(
  name: "hiramake",
  platforms: [.macOS(.v26)],
  dependencies: [.package(path: "../../packages/swift")],
  targets: [
    // macOS-only headless logic, which the tests run without building the app.
    .target(
      name: "HiramakeMac",
      dependencies: [.product(name: "HiramakeCore", package: "swift")]
    ),
    .executableTarget(
      name: "hiramake",
      dependencies: [.product(name: "HiramakeCore", package: "swift"), "HiramakeMac", "Sparkle"]
    ),
    // Puts a new version of the app in the place of this one (`AppUpdater.swift`). Only what is built of it, as its own
    // package names it: all of its repository takes minutes to fetch.
    .binaryTarget(
      name: "Sparkle",
      url: "https://github.com/sparkle-project/Sparkle/releases/download/2.11.2/Sparkle-for-Swift-Package-Manager.zip",
      checksum: "0510ce38ba0f7404ea1898c90eb6126990f995fca74e6d0e6145651e5896fa68"
    ),
    .testTarget(
      name: "HiramakeMacTests",
      dependencies: ["HiramakeMac", .product(name: "HiramakeCore", package: "swift")]
    ),
  ]
)
