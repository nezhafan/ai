import AppKit
import UniformTypeIdentifiers

@MainActor
enum SystemPanels {
    static func chooseApplication() -> URL? {
        let panel = NSOpenPanel()
        panel.title = "选择要添加的 App"
        panel.prompt = "添加"
        panel.message = "请选择一个 .app 应用"
        panel.allowsMultipleSelection = false
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowedContentTypes = [.applicationBundle]
        panel.directoryURL = URL(fileURLWithPath: "/Applications", isDirectory: true)
        return panel.runModal() == .OK ? panel.url : nil
    }

    static func chooseIcon() -> URL? {
        let panel = NSOpenPanel()
        panel.title = "选择脚本命令图标"
        panel.prompt = "使用图标"
        panel.allowsMultipleSelection = false
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowedContentTypes = [.png, .jpeg, .heic, .icns]
        return panel.runModal() == .OK ? panel.url : nil
    }

    static func chooseFolder() -> URL? {
        let panel = NSOpenPanel()
        panel.title = "选择要添加的文件夹"
        panel.prompt = "添加"
        panel.allowsMultipleSelection = false
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        return panel.runModal() == .OK ? panel.url : nil
    }

}
