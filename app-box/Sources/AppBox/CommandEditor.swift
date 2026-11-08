import AppBoxCore
import AppKit
import SwiftUI

struct CommandDraft {
    var name = ""
    var command = ""
    var stopCommand = ""
    var customActions: [CustomCommandAction] = []
    var statusCommand = ""
    var iconFilename: String?
}

struct CommandEditor: View {
    @Environment(\.dismiss) private var dismiss
    @State private var draft: CommandDraft
    let iconImporter: IconImporter
    let isEditing: Bool
    let onSave: (CommandDraft) throws -> Void
    let onError: (Error) -> Void

    init(
        draft: CommandDraft = CommandDraft(),
        iconImporter: IconImporter,
        isEditing: Bool = false,
        onSave: @escaping (CommandDraft) throws -> Void,
        onError: @escaping (Error) -> Void
    ) {
        _draft = State(initialValue: draft)
        self.iconImporter = iconImporter
        self.isEditing = isEditing
        self.onSave = onSave
        self.onError = onError
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                VStack(alignment: .leading, spacing: 3) {
                    Text(isEditing ? "编辑脚本命令" : "添加脚本命令")
                        .font(.title2.bold())
                    Text("点击图标执行启动脚本命令；右键“退出”执行退出脚本命令。")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                commandIcon
            }

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 7) {
                        Text("名称")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        TextField("例如：刷新项目", text: $draft.name)
                            .textFieldStyle(.roundedBorder)
                    }

                    commandSection(
                        title: "启动脚本命令",
                        text: $draft.command,
                        height: 52
                    )

                    commandSection(
                        title: "退出脚本命令（可选）",
                        text: $draft.stopCommand,
                        height: 52
                    )

                    VStack(alignment: .leading, spacing: 9) {
                        HStack(spacing: 5) {
                            Text("运行状态检查（可选，通过 grep 匹配非空字符串判断）")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.secondary)
                            Image(systemName: "info.circle")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .help(
                                    "举例:docker inspect --format='{{.State.Status}}' redis | grep \"running\""
                                )
                                .accessibilityLabel("运行状态检查示例")
                        }
                        commandTextEditor(text: $draft.statusCommand, height: 52)
                    }

                    VStack(alignment: .leading, spacing: 9) {
                        HStack {
                            Text("其它操作")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.secondary)
                            Spacer()
                            Button("添加其它操作") {
                                draft.customActions.append(
                                    CustomCommandAction(name: "", command: "")
                                )
                            }
                        }

                        ForEach($draft.customActions) { $action in
                            VStack(alignment: .leading, spacing: 7) {
                                HStack {
                                    TextField("操作名称", text: $action.name)
                                        .textFieldStyle(.roundedBorder)
                                    Button(role: .destructive) {
                                        draft.customActions.removeAll { $0.id == action.id }
                                    } label: {
                                        Image(systemName: "minus.circle.fill")
                                    }
                                    .buttonStyle(.borderless)
                                    .help("移除这个操作")
                                }
                                commandTextEditor(
                                    text: $action.command,
                                    height: 52,
                                    font: .system(.caption, design: .monospaced)
                                )
                            }
                            .padding(10)
                            .background(
                                Color.primary.opacity(0.04),
                                in: RoundedRectangle(cornerRadius: 10)
                            )
                        }
                    }

                }
                .padding(.trailing, 4)
            }

            HStack {
                Button("选择图标…") {
                    guard let url = SystemPanels.chooseIcon() else { return }
                    do {
                        draft.iconFilename = try iconImporter.importIcon(from: url)
                    } catch {
                        onError(error)
                    }
                }
                if draft.iconFilename != nil {
                    Button("清除图标") { draft.iconFilename = nil }
                }
                Spacer()
                Button("取消") { dismiss() }
                    .keyboardShortcut(.cancelAction)
                Button("保存") {
                    do {
                        try onSave(draft)
                        dismiss()
                    } catch {
                        onError(error)
                    }
                }
                .keyboardShortcut(.defaultAction)
                .disabled(
                    draft.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                    draft.command.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                    draft.customActions.contains {
                        $0.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                        $0.command.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    }
                )
            }
        }
        .padding(24)
        .frame(width: 620, height: 560)
    }

    private func commandSection(
        title: String,
        text: Binding<String>,
        height: CGFloat
    ) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            commandTextEditor(text: text, height: height)
        }
    }

    private func commandTextEditor(
        text: Binding<String>,
        height: CGFloat,
        font: Font = .system(.body, design: .monospaced)
    ) -> some View {
        TextEditor(text: normalizedCommandText(text))
            .font(font)
            .scrollContentBackground(.hidden)
            .padding(6)
            .frame(minHeight: height)
            .background(
                Color(nsColor: .textBackgroundColor),
                in: RoundedRectangle(cornerRadius: 8)
            )
            .overlay {
                RoundedRectangle(cornerRadius: 8)
                    .strokeBorder(Color.primary.opacity(0.12))
            }
    }

    private func normalizedCommandText(_ text: Binding<String>) -> Binding<String> {
        Binding(
            get: { text.wrappedValue },
            set: { text.wrappedValue = CommandText.normalizedQuotes($0) }
        )
    }

    @ViewBuilder
    private var commandIcon: some View {
        if let filename = draft.iconFilename,
           let url = iconImporter.iconURL(for: filename),
           let image = NSImage(contentsOf: url) {
            Image(nsImage: image)
                .resizable()
                .scaledToFit()
                .frame(width: 52, height: 52)
        } else {
            Image(systemName: "terminal.fill")
                .resizable()
                .scaledToFit()
                .symbolRenderingMode(.monochrome)
                .foregroundStyle(.primary)
                .frame(width: 44, height: 44)
        }
    }
}
