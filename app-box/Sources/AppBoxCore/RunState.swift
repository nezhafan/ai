import Foundation

public enum RunStatus {
    public static func statusCommand(for item: AppItem) -> String? {
        guard item.kind == .command,
              let command = item.statusCommand?
                .trimmingCharacters(in: .whitespacesAndNewlines),
              !command.isEmpty else {
            return nil
        }
        return command
    }

    public static func isRunning(output: String) -> Bool {
        !output.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
}

public enum CommandStatusSchedule {
    public static let afterExitDeadlines: [Duration] = [
        .seconds(1),
        .seconds(3),
        .seconds(5)
    ]
}
