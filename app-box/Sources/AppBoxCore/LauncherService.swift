import AppKit
import Foundation

public struct CommandResult: Equatable, Sendable {
    public let exitCode: Int32
    public let output: String
    public var succeeded: Bool { exitCode == 0 }

    public init(exitCode: Int32, output: String) {
        self.exitCode = exitCode
        self.output = output
    }
}

public enum LaunchError: LocalizedError, Equatable {
    case invalidApplication
    case invalidFolder
    case missingCommand
    case invalidWorkingDirectory
    case processLaunchFailed
    case applicationOpenFailed
    case applicationNotRunning
    case applicationQuitFailed
    case folderOpenFailed

    public var errorDescription: String? {
        switch self {
        case .invalidApplication:
            return "该 App 已被移动或删除，请重新定位。"
        case .invalidFolder:
            return "该文件夹已被移动或删除。"
        case .missingCommand:
            return "脚本命令内容不能为空。"
        case .invalidWorkingDirectory:
            return "工作目录不存在或不可访问。"
        case .processLaunchFailed:
            return "无法启动脚本命令进程。"
        case .applicationOpenFailed:
            return "无法打开该 App。"
        case .applicationNotRunning:
            return "该 App 当前没有运行。"
        case .applicationQuitFailed:
            return "无法退出该 App。"
        case .folderOpenFailed:
            return "无法打开该文件夹。"
        }
    }
}

public protocol ShellCommandExecuting: Sendable {
    func execute(command: String, workingDirectory: URL?) async throws -> CommandResult
}

public actor ShellCommandExecutor: ShellCommandExecuting {
    public init() {}

    public func execute(command: String, workingDirectory: URL?) async throws -> CommandResult {
        let temporaryDirectory = FileManager.default.temporaryDirectory
            .appendingPathComponent("AppBoxRun-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(
            at: temporaryDirectory,
            withIntermediateDirectories: true
        )
        defer { try? FileManager.default.removeItem(at: temporaryDirectory) }

        let stdoutURL = temporaryDirectory.appendingPathComponent("stdout")
        let stderrURL = temporaryDirectory.appendingPathComponent("stderr")
        FileManager.default.createFile(atPath: stdoutURL.path, contents: nil)
        FileManager.default.createFile(atPath: stderrURL.path, contents: nil)

        let stdout = try FileHandle(forWritingTo: stdoutURL)
        let stderr = try FileHandle(forWritingTo: stderrURL)
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/zsh")
        process.arguments = ["-lc", command]
        process.currentDirectoryURL = workingDirectory ?? FileManager.default.homeDirectoryForCurrentUser
        process.standardOutput = stdout
        process.standardError = stderr

        do {
            try process.run()
        } catch {
            try? stdout.close()
            try? stderr.close()
            throw LaunchError.processLaunchFailed
        }
        process.waitUntilExit()
        try? stdout.close()
        try? stderr.close()

        let stdoutData = try Self.readLimited(stdoutURL, byteCount: 32_768)
        let stderrData = try Self.readLimited(stderrURL, byteCount: 32_768)
        let output = Self.trim(String(decoding: stdoutData + stderrData, as: UTF8.self))
        return CommandResult(exitCode: process.terminationStatus, output: output)
    }

    static func readLimited(_ url: URL, byteCount: Int) throws -> Data {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        return try handle.read(upToCount: byteCount) ?? Data()
    }

    static func trim(_ output: String) -> String {
        String(output.prefix(65_536)).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

@MainActor
public final class LauncherService {
    private let executor: ShellCommandExecuting

    public init(executor: ShellCommandExecuting = ShellCommandExecutor()) {
        self.executor = executor
    }

    public func validateWorkingDirectory(_ path: String?) throws {
        guard let path, !path.isEmpty else { return }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: path, isDirectory: &isDirectory),
              isDirectory.boolValue else {
            throw LaunchError.invalidWorkingDirectory
        }
    }

    public func validateApplication(_ path: String?) throws {
        guard let path, path.lowercased().hasSuffix(".app"),
              FileManager.default.fileExists(atPath: path) else {
            throw LaunchError.invalidApplication
        }
    }

    public func launchCommand(
        command: String,
        workingDirectory: String?
    ) async throws -> CommandResult {
        guard !command.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw LaunchError.missingCommand
        }
        try validateWorkingDirectory(workingDirectory)
        let directory = workingDirectory.map { URL(fileURLWithPath: $0) }
        return try await executor.execute(command: command, workingDirectory: directory)
    }

    public func launchApplication(at path: String?) async throws {
        try validateApplication(path)
        guard let path else { throw LaunchError.invalidApplication }
        let url = URL(fileURLWithPath: path)
        try await withCheckedThrowingContinuation {
            (continuation: CheckedContinuation<Void, Error>) in
            NSWorkspace.shared.openApplication(
                at: url,
                configuration: NSWorkspace.OpenConfiguration()
            ) { _, error in
                if let error {
                    continuation.resume(throwing: error)
                } else {
                    continuation.resume()
                }
            }
        }
    }

    public func openFolder(at path: String?) throws {
        try validateFolder(path)
        guard let path else { throw LaunchError.invalidFolder }
        guard NSWorkspace.shared.open(URL(fileURLWithPath: path)) else {
            throw LaunchError.folderOpenFailed
        }
    }

    public func validateFolder(_ path: String?) throws {
        guard let path, !path.isEmpty else { throw LaunchError.invalidFolder }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: path, isDirectory: &isDirectory),
              isDirectory.boolValue else {
            throw LaunchError.invalidFolder
        }
    }

    public func quitApplication(at path: String?) throws {
        try validateApplication(path)
        guard let path else { throw LaunchError.invalidApplication }
        let targetURL = URL(fileURLWithPath: path).standardizedFileURL
        let bundleIdentifier = Bundle(url: targetURL)?.bundleIdentifier
        let running = NSWorkspace.shared.runningApplications.filter { application in
            if application.bundleURL?.standardizedFileURL == targetURL {
                return true
            }
            guard let bundleIdentifier else { return false }
            return application.bundleIdentifier == bundleIdentifier
        }
        guard !running.isEmpty else {
            throw LaunchError.applicationNotRunning
        }
        guard running.allSatisfy({ $0.terminate() }) else {
            throw LaunchError.applicationQuitFailed
        }
    }
}
