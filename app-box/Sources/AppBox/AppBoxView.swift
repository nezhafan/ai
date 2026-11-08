import AppBoxCore
import AppKit
import Combine
import SwiftUI
import UniformTypeIdentifiers

private struct CommandSheet: Identifiable {
    let id = UUID()
    let item: AppItem?
}

struct AppBoxView: View {
    @ObservedObject var store: LibraryStore
    @StateObject private var activity = ActivityCenter.shared
    @State private var commandSheet: CommandSheet?
    @State private var alertMessage: String?
    @State private var pendingDeletion: AppItem?
    @State private var draggedID: UUID?
    @State private var runningStatusItemIDs: Set<UUID> = []

    private let iconImporter = IconImporter()
    private let launcher = LauncherService()

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider()
            content
            if let lastError = activity.lastError {
                Divider()
                errorBar(lastError)
            }
        }
        .background(Color(nsColor: .windowBackgroundColor))
        .background(WindowAccessor())
        .onAppear(perform: refreshCommandRunStates)
        .onReceive(
            NotificationCenter.default.publisher(for: .appBoxWindowDidShow)
        ) { _ in
            refreshCommandRunStates()
        }
        .sheet(item: $commandSheet) { sheet in
            CommandEditor(
                draft: draft(for: sheet.item),
                iconImporter: iconImporter,
                isEditing: sheet.item != nil,
                onSave: { try saveCommand($0, editing: sheet.item) },
                onError: { alertMessage = $0.appBoxDescription }
            )
        }
        .alert(
            "删除“\(pendingDeletion?.name ?? "")”？",
            isPresented: Binding(
                get: { pendingDeletion != nil },
                set: { if !$0 { pendingDeletion = nil } }
            )
        ) {
            Button("取消", role: .cancel) { pendingDeletion = nil }
            Button("删除", role: .destructive) {
                guard let item = pendingDeletion else { return }
                do {
                    try store.remove(id: item.id)
                } catch {
                    alertMessage = error.appBoxDescription
                }
                pendingDeletion = nil
            }
        } message: {
            Text("此操作只会移除盒子里的入口，不会删除原 App、文件夹或文件。")
        }
        .alert(
            "操作失败",
            isPresented: Binding(
                get: { alertMessage != nil },
                set: { if !$0 { alertMessage = nil } }
            )
        ) {
            Button("好") { alertMessage = nil }
        } message: {
            Text(alertMessage ?? "")
        }
    }

    private var header: some View {
        HStack(spacing: 14) {
            Image(systemName: "shippingbox.fill")
                .font(.system(size: 25, weight: .semibold))
                .symbolRenderingMode(.hierarchical)
                .foregroundStyle(.blue)

            VStack(alignment: .leading, spacing: 1) {
                Text("App 盒子")
                    .font(.title2.bold())
                Text("应用与脚本命令，一键抵达")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Spacer()

            Button {
                addApplication()
            } label: {
                Label("添加 App", systemImage: "plus.app")
            }
            .controlSize(.large)

            Button {
                addFolder()
            } label: {
                Label("添加文件夹", systemImage: "folder.badge.plus")
            }
            .controlSize(.large)

            Button {
                commandSheet = CommandSheet(item: nil)
            } label: {
                Label("添加脚本命令", systemImage: "terminal")
            }
            .controlSize(.large)
        }
        .padding(.horizontal, 22)
        .padding(.vertical, 16)
    }

    @ViewBuilder
    private var content: some View {
        if store.items.isEmpty {
            emptyState
        } else {
            ScrollView {
                LazyVGrid(
                    columns: [GridItem(.adaptive(minimum: 124), spacing: 18)],
                    alignment: .leading,
                    spacing: 18
                ) {
                    ForEach(store.items) { item in
                        ItemCard(
                            item: item,
                            iconURL: iconURL(for: item),
                            isRunning: isRunning(item),
                            isUnavailable: isUnavailable(item),
                            onLaunch: { launch(item) },
                            onQuit: { quit(item) },
                            onCustomAction: { action in
                                runCustomAction(action, item: item)
                            },
                            onEdit: { commandSheet = CommandSheet(item: item) },
                            onDelete: { pendingDeletion = item }
                        )
                        .onDrag {
                            draggedID = item.id
                            return NSItemProvider(object: item.id.uuidString as NSString)
                        }
                        .onDrop(
                            of: [UTType.plainText],
                            delegate: CardDropDelegate(
                                targetItem: item,
                                store: store,
                                draggedID: $draggedID
                            )
                        )
                    }
                }
                .padding(22)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private var emptyState: some View {
        VStack(spacing: 14) {
            Image(systemName: "shippingbox")
                .font(.system(size: 52, weight: .light))
                .foregroundStyle(.tertiary)
            Text("盒子还是空的")
                .font(.title3.weight(.semibold))
            Text("添加一个 App，或创建一条后台脚本命令。")
                .foregroundStyle(.secondary)
            HStack {
                Button("添加 App") { addApplication() }
                Button("添加文件夹") { addFolder() }
                Button("添加脚本命令") { commandSheet = CommandSheet(item: nil) }
            }
            .controlSize(.large)
            .padding(.top, 4)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func errorBar(_ detail: String) -> some View {
        DisclosureGroup {
            ScrollView {
                Text(detail)
                    .font(.system(.caption, design: .monospaced))
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, 8)
            }
            .frame(maxHeight: 150)
        } label: {
            HStack {
                Image(systemName: "exclamationmark.triangle.fill")
                    .foregroundStyle(.orange)
                Text("最近一次脚本命令失败")
                    .font(.callout.weight(.semibold))
                Spacer()
                Button("清除") { activity.clearError() }
                    .buttonStyle(.link)
            }
        }
        .padding(.horizontal, 22)
        .padding(.vertical, 12)
        .background(Color.orange.opacity(0.07))
    }

    private func addApplication() {
        guard let url = SystemPanels.chooseApplication() else { return }
        do {
            try launcher.validateApplication(url.path)
            let iconFilename = try iconImporter.importApplicationIcon(at: url)
            try store.addApplication(
                name: applicationName(at: url),
                path: url.path,
                iconFilename: iconFilename
            )
        } catch {
            alertMessage = error.appBoxDescription
        }
    }

    private func addFolder() {
        guard let url = SystemPanels.chooseFolder() else { return }
        do {
            try launcher.validateFolder(url.path)
            let iconFilename = try iconImporter.importFolderIcon(at: url)
            try store.addFolder(
                name: url.lastPathComponent,
                path: url.path,
                iconFilename: iconFilename
            )
        } catch {
            alertMessage = error.appBoxDescription
        }
    }

    private func launch(_ item: AppItem) {
        switch item.kind {
        case .application:
            Task {
                do {
                    try await launcher.launchApplication(at: item.applicationPath)
                } catch {
                    alertMessage = error.appBoxDescription
                }
            }
        case .folder:
            do {
                try launcher.openFolder(at: item.applicationPath)
            } catch {
                alertMessage = error.appBoxDescription
            }
        case .command:
            Task {
                activity.begin(item: item)
                do {
                    let result = try await launcher.launchCommand(
                        command: item.command ?? "",
                        workingDirectory: nil
                    )
                    await activity.finish(item: item, result: result)
                    await refreshCommandRunState(for: item)
                } catch {
                    activity.reportFailure(item: item, message: error.appBoxDescription)
                }
            }
        }
    }

    private func quit(_ item: AppItem) {
        switch item.kind {
        case .application:
            do {
                try launcher.quitApplication(at: item.applicationPath)
            } catch {
                alertMessage = error.appBoxDescription
            }
        case .folder:
            return
        case .command:
            guard let stopCommand = item.stopCommand,
                  !stopCommand.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                alertMessage = "这条脚本命令还没有设置退出脚本命令。请先点击编辑图标修改。"
                return
            }
            Task {
                activity.begin(item: item)
                do {
                    let result = try await launcher.launchCommand(
                        command: stopCommand,
                        workingDirectory: nil
                    )
                    await activity.finish(item: item, result: result)
                    await refreshCommandRunStateAfterExit(for: item)
                } catch {
                    activity.reportFailure(item: item, message: error.appBoxDescription)
                }
            }
        }
    }

    private func runCustomAction(_ action: CustomCommandAction, item: AppItem) {
        Task {
            activity.begin(item: item)
            do {
                let result = try await launcher.launchCommand(
                    command: action.command,
                    workingDirectory: nil
                )
                await activity.finish(item: item, result: result)
                await refreshCommandRunState(for: item)
            } catch {
                activity.reportFailure(item: item, message: error.appBoxDescription)
            }
        }
    }

    private func draft(for item: AppItem?) -> CommandDraft {
        guard let item else { return CommandDraft() }
        return CommandDraft(
            name: item.name,
            command: CommandText.normalizedQuotes(item.command ?? ""),
            stopCommand: CommandText.normalizedQuotes(item.stopCommand ?? ""),
            customActions: item.customActions.map {
                CustomCommandAction(
                    id: $0.id,
                    name: $0.name,
                    command: CommandText.normalizedQuotes($0.command)
                )
            },
            statusCommand: CommandText.normalizedQuotes(item.statusCommand ?? ""),
            iconFilename: item.iconFilename
        )
    }

    private func saveCommand(_ draft: CommandDraft, editing item: AppItem?) throws {
        let launchCommand = CommandText.normalizedQuotes(draft.command)
        let stopCommand = CommandText.normalizedQuotes(draft.stopCommand)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let statusCommand = CommandText.normalizedQuotes(draft.statusCommand)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let name = draft.name.trimmingCharacters(in: .whitespacesAndNewlines)
        let customActions = draft.customActions.map {
            CustomCommandAction(
                id: $0.id,
                name: $0.name.trimmingCharacters(in: .whitespacesAndNewlines),
                command: CommandText.normalizedQuotes($0.command)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
            )
        }
        if let item {
            try store.updateCommand(
                id: item.id,
                name: name,
                command: launchCommand,
                stopCommand: stopCommand.isEmpty ? nil : stopCommand,
                customActions: customActions,
                statusCommand: statusCommand.isEmpty ? nil : statusCommand,
                iconFilename: draft.iconFilename
            )
        } else {
            try store.addCommand(
                name: name,
                command: launchCommand,
                stopCommand: stopCommand.isEmpty ? nil : stopCommand,
                customActions: customActions,
                statusCommand: statusCommand.isEmpty ? nil : statusCommand,
                iconFilename: draft.iconFilename
            )
        }
    }

    private func iconURL(for item: AppItem) -> URL? {
        guard let filename = item.iconFilename else { return nil }
        return iconImporter.iconURL(for: filename)
    }

    private func isUnavailable(_ item: AppItem) -> Bool {
        guard item.kind != .command else { return false }
        guard let path = item.applicationPath else {
            return true
        }
        return !FileManager.default.fileExists(atPath: path)
    }

    private func isRunning(_ item: AppItem) -> Bool {
        activity.isRunning(item.id) || runningStatusItemIDs.contains(item.id)
    }

    private func refreshCommandRunStates() {
        Task {
            var updatedIDs: Set<UUID> = []

            for item in store.items where item.kind == .command {
                if await probeCommandRunState(for: item) {
                    updatedIDs.insert(item.id)
                }
            }

            runningStatusItemIDs = updatedIDs
        }
    }

    private func refreshCommandRunState(for item: AppItem) async {
        let isRunning = await probeCommandRunState(for: item)
        if isRunning {
            runningStatusItemIDs.insert(item.id)
        } else {
            runningStatusItemIDs.remove(item.id)
        }
    }

    private func refreshCommandRunStateAfterExit(for item: AppItem) async {
        let clock = ContinuousClock()
        let startedAt = clock.now

        for deadline in CommandStatusSchedule.afterExitDeadlines {
            let elapsed = startedAt.duration(to: clock.now)
            if deadline > elapsed {
                try? await Task.sleep(for: deadline - elapsed)
            }
            guard !Task.isCancelled,
                  store.items.contains(where: {
                      $0.id == item.id && $0.kind == .command
                  }) else {
                return
            }
            await refreshCommandRunState(for: item)
        }
    }

    private func probeCommandRunState(for item: AppItem) async -> Bool {
        guard let statusCommand = RunStatus.statusCommand(for: item) else {
            return false
        }
        do {
            let result = try await launcher.launchCommand(
                command: statusCommand,
                workingDirectory: nil
            )
            return RunStatus.isRunning(output: result.output)
        } catch {
            return false
        }
    }

    private func applicationName(at url: URL) -> String {
        if let bundle = Bundle(url: url) {
            if let name = bundle.localizedInfoDictionary?["CFBundleDisplayName"] as? String,
               !name.isEmpty {
                return name
            }
            if let name = bundle.infoDictionary?["CFBundleDisplayName"] as? String,
               !name.isEmpty {
                return name
            }
            if let name = bundle.infoDictionary?["CFBundleName"] as? String,
               !name.isEmpty {
                return name
            }
        }
        return url.deletingPathExtension().lastPathComponent
    }
}
