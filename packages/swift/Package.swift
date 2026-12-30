// swift-tools-version: 6.2
import PackageDescription

let package = Package(
  name: "HiramakeSwift",
  platforms: [.macOS(.v26), .iOS(.v26)],
  products: [.library(name: "HiramakeCore", targets: ["HiramakeCore"])],
  targets: [
    // Shared headless logic for both macOS and iOS apps.
    .target(name: "HiramakeCore"),
    .testTarget(name: "HiramakeCoreTests", dependencies: ["HiramakeCore"], exclude: ["Fixtures"]),
  ]
)
