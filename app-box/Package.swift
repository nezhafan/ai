// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "AppBox",
    platforms: [.macOS(.v14)],
    products: [
        .library(name: "AppBoxCore", targets: ["AppBoxCore"]),
        .executable(name: "AppBox", targets: ["AppBox"])
    ],
    targets: [
        .target(name: "AppBoxCore"),
        .executableTarget(name: "AppBox", dependencies: ["AppBoxCore"])
    ]
)
