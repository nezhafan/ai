import Combine
import Foundation
import UserNotifications

public enum ActivityStatus: Equatable, Sendable {
    case idle
    case running(name: String)
    case success(name: String)
    case failure(name: String)
}

public enum ItemActivityState: Equatable, Sendable {
    case idle
    case running
    case failed
}

public protocol NotificationSending {
    func notifyFailure(name: String, detail: String)
}

public struct SystemNotificationService: NotificationSending {
    public init() {}

    public func requestAuthorization() async {
        _ = try? await UNUserNotificationCenter.current()
            .requestAuthorization(options: [.alert, .sound])
    }

    public func notifyFailure(name: String, detail: String) {
        let content = UNMutableNotificationContent()
        content.title = "执行失败"
        content.body = String("\(name)\n\(detail)".prefix(240))
        content.sound = .default
        let request = UNNotificationRequest(
            identifier: UUID().uuidString,
            content: content,
            trigger: nil
        )
        UNUserNotificationCenter.current().add(request)
    }
}

@MainActor
public final class ActivityCenter: ObservableObject {
    public static let shared = ActivityCenter(notifier: SystemNotificationService())

    @Published public private(set) var status: ActivityStatus = .idle
    @Published public private(set) var lastError: String?
    @Published public private(set) var runningItemIDs: Set<UUID> = []
    @Published public private(set) var itemStates: [UUID: ItemActivityState] = [:]
    private let notifier: NotificationSending
    private var successResetTask: Task<Void, Never>?

    public init(notifier: NotificationSending) {
        self.notifier = notifier
    }

    public func begin(item: AppItem) {
        successResetTask?.cancel()
        lastError = nil
        runningItemIDs.insert(item.id)
        itemStates[item.id] = .running
        status = .running(name: item.name)
    }

    public func finish(item: AppItem, result: CommandResult) async {
        runningItemIDs.remove(item.id)
        if result.succeeded {
            itemStates[item.id] = .idle
            status = .success(name: item.name)
            successResetTask?.cancel()
            successResetTask = Task { [weak self] in
                try? await Task.sleep(for: .seconds(2))
                guard !Task.isCancelled, let self else { return }
                guard case .success(let name) = self.status, name == item.name else { return }
                self.status = .idle
            }
        } else {
            let detail = result.output.isEmpty
                ? "退出码 \(result.exitCode)"
                : result.output
            lastError = "退出码 \(result.exitCode)\n\(detail)"
            itemStates[item.id] = .failed
            status = .failure(name: item.name)
            notifier.notifyFailure(name: item.name, detail: detail)
        }
    }

    public func reportFailure(item: AppItem, message: String) {
        runningItemIDs.remove(item.id)
        lastError = message
        itemStates[item.id] = .failed
        status = .failure(name: item.name)
        notifier.notifyFailure(name: item.name, detail: message)
    }

    public func isRunning(_ id: UUID) -> Bool {
        runningItemIDs.contains(id)
    }

    public func state(for id: UUID) -> ItemActivityState {
        itemStates[id] ?? .idle
    }

    public func clearError() {
        lastError = nil
    }
}
