// swift-tools-version: 6.2
import PackageDescription

let package = Package(
  name: "hiramake",
  platforms: [.macOS(.v26), .iOS(.v26)],
  // For the app on the phone (`apps/ios`).
  products: [.library(name: "HiramakeCore", targets: ["HiramakeCore"])],
  targets: [
    // What the app does without a screen, which the tests run.
    .target(name: "HiramakeCore"),
    .executableTarget(name: "hiramake", dependencies: ["HiramakeCore"]),
    .testTarget(name: "HiramakeCoreTests", dependencies: ["HiramakeCore"], exclude: ["Fixtures"]),
  ]
)
