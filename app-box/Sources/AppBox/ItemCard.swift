import AppKit
import AppBoxCore
import SwiftUI

struct ItemCard: View {
    let item: AppItem
    let iconURL: URL?
    let isRunning: Bool
    let isUnavailable: Bool
    let onLaunch: () -> Void
    let onQuit: () -> Void
    let onCustomAction: (CustomCommandAction) -> Void
    let onEdit: () -> Void
    let onDelete: () -> Void

    @State private var isHovered = false

    var body: some View {
        ZStack(alignment: .topTrailing) {
            cardContent
            if isHovered {
                actionControls
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .onContinuousHover { phase in
            switch phase {
            case .active:
                isHovered = true
            case .ended:
                isHovered = false
            }
        }
        .onDisappear {
            isHovered = false
        }
        .onTapGesture(count: 2, perform: onLaunch)
        .focusable()
        .focusEffectDisabled()
        .onKeyPress(.return) {
            onLaunch()
            return .handled
        }
        .contextMenu {
            if item.kind == .application {
                Button("退出", action: onQuit)
            } else if item.kind == .command {
                ForEach(item.customActions) { action in
                    Button(action.name) {
                        onCustomAction(action)
                    }
                }
                if hasStopCommand {
                    Button("退出", action: onQuit)
                }
            }
        }
        .help("\(item.name)\n\(helpText)")
    }

    private var cardContent: some View {
        VStack(spacing: 6) {
            ZStack(alignment: .bottomTrailing) {
                icon
                    .frame(width: 58, height: 58)
                    .opacity(isUnavailable ? 0.45 : 1)

                if isUnavailable {
                    Image(systemName: "questionmark.circle.fill")
                        .font(.title3)
                        .symbolRenderingMode(.palette)
                        .foregroundStyle(.white, .orange)
                }
            }

            Text(item.name)
                .font(.system(size: 13, weight: .medium))
                .lineLimit(1)
                .truncationMode(.tail)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)

            Text(kindLabel)
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 11)
        .frame(width: 124, height: 126)
        .background(cardBackground)
        .overlay {
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(
                    Color.primary.opacity(isHovered ? 0.12 : 0.05),
                    lineWidth: 1
                )
        }
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(alignment: .topLeading) {
            if isRunning {
                runStateIcon
                    .padding(8)
            }
        }
    }

    private var actionControls: some View {
        HStack(spacing: 6) {
            if item.kind == .command {
                Button(action: onEdit) {
                    Image(systemName: "pencil")
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .focusEffectDisabled()
                .help("编辑脚本命令")
            }
            Button(role: .destructive, action: onDelete) {
                Image(systemName: "trash")
                    .foregroundStyle(.secondary)
            }
            .buttonStyle(.plain)
            .focusEffectDisabled()
            .help("删除")
        }
        .padding(8)
    }

    @ViewBuilder
    private var icon: some View {
        if let iconURL, let image = NSImage(contentsOf: iconURL) {
            Image(nsImage: image)
                .resizable()
                .interpolation(.high)
                .scaledToFit()
        } else {
            Image(systemName: fallbackSymbol)
                .resizable()
                .scaledToFit()
                .symbolRenderingMode(.monochrome)
                .foregroundStyle(fallbackColor)
                .padding(8)
        }
    }

    private var fallbackSymbol: String {
        if isUnavailable {
            return "questionmark.square.dashed"
        }
        switch item.kind {
        case .application:
            return "square.grid.2x2.fill"
        case .command:
            return "terminal.fill"
        case .folder:
            return "folder.fill"
        }
    }

    private var fallbackColor: Color {
        switch item.kind {
        case .application:
            return .blue
        case .command:
            return .primary
        case .folder:
            return .blue
        }
    }

    private var helpText: String {
        switch item.kind {
        case .application:
            return item.applicationPath ?? ""
        case .folder:
            return item.applicationPath ?? ""
        case .command:
            let launch = item.command ?? ""
            var lines = ["启动：\(launch)"]
            if let stop = item.stopCommand, !stop.isEmpty {
                lines.append("退出：\(stop)")
            }
            for action in item.customActions {
                lines.append("\(action.name)：\(action.command)")
            }
            return lines.joined(separator: "\n")
        }
    }

    private var kindLabel: String {
        switch item.kind {
        case .application:
            return "应用"
        case .command:
            return "脚本命令"
        case .folder:
            return "文件夹"
        }
    }

    private var hasStopCommand: Bool {
        guard let stopCommand = item.stopCommand else { return false }
        return !stopCommand.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var cardBackground: some ShapeStyle {
        if isHovered {
            return AnyShapeStyle(Color.primary.opacity(0.065))
        }
        return AnyShapeStyle(Color(nsColor: .controlBackgroundColor).opacity(0.65))
    }

    private var runStateIcon: some View {
        Image(systemName: "play.circle.fill")
            .font(.system(size: 14, weight: .semibold))
            .symbolRenderingMode(.palette)
            .foregroundStyle(.white, .green)
            .accessibilityLabel("运行中")
            .help("运行中")
    }
}
