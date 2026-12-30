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
      dependencies: [.product(name: "HiramakeCore", package: "swift"), "HiramakeMac"]
    ),
    .testTarget(
      name: "HiramakeMacTests",
      dependencies: ["HiramakeMac", .product(name: "HiramakeCore", package: "swift")]
    ),
  ]
)
