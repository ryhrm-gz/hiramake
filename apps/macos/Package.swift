// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "hiramake",
  platforms: [.macOS("14.5")],
  targets: [
    // What the app does without a screen, which the tests run.
    .target(name: "HiramakeCore"),
    .executableTarget(name: "hiramake", dependencies: ["HiramakeCore"]),
    .testTarget(name: "HiramakeCoreTests", dependencies: ["HiramakeCore"], exclude: ["Fixtures"]),
  ]
)
