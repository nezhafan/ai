import AppBoxCore
import AppKit
import Combine

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var statusItem: NSStatusItem!
    private var statusMenu = NSMenu()
    private var statusCancellable: AnyCancellable?
    private var errorCancellable: AnyCancellable?
    private let notifier = SystemNotificationService()

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.button?.image = NSImage(
            systemSymbolName: "shippingbox",
            accessibilityDescription: "App 盒子"
        )
        statusItem.button?.toolTip = "App 盒子"
        statusItem.button?.target = self
        statusItem.button?.action = #selector(statusItemClicked)
        let rightClick = NSClickGestureRecognizer(
            target: self,
            action: #selector(showStatusMenu)
        )
        rightClick.buttonMask = 0x2
        statusItem.button?.addGestureRecognizer(rightClick)
        rebuildMenu()
        Task { await notifier.requestAuthorization() }
        statusCancellable = ActivityCenter.shared.$status
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in self?.rebuildMenu() }
        errorCancellable = ActivityCenter.shared.$lastError
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in self?.rebuildMenu() }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    func applicationShouldHandleReopen(
        _ sender: NSApplication,
        hasVisibleWindows flag: Bool
    ) -> Bool {
        WindowCoordinator.shared.show()
        return true
    }

    @objc private func showWindow() {
        WindowCoordinator.shared.show()
    }

    @objc private func statusItemClicked() {
        WindowCoordinator.shared.toggleVisibility()
    }

    @objc private func showStatusMenu() {
        guard let button = statusItem.button else { return }
        rebuildMenu()
        statusMenu.popUp(
            positioning: nil,
            at: NSPoint(x: 0, y: button.bounds.height + 4),
            in: button
        )
    }

    private func rebuildMenu() {
        let menu = NSMenu()
        let openItem = NSMenuItem(
            title: "打开 App 盒子",
            action: #selector(showWindow),
            keyEquivalent: ""
        )
        openItem.target = self
        menu.addItem(openItem)
        menu.addItem(.separator())

        let statusText: String
        let imageName: String
        switch ActivityCenter.shared.status {
        case .idle:
            statusText = "空闲"
            imageName = "shippingbox"
        case .running(let name):
            statusText = "正在运行：\(name)"
            imageName = "shippingbox.fill"
        case .success(let name):
            statusText = "已完成：\(name)"
            imageName = "checkmark.circle.fill"
        case .failure(let name):
            statusText = "执行失败：\(name)"
            imageName = "exclamationmark.triangle.fill"
        }
        statusItem.button?.image = NSImage(
            systemSymbolName: imageName,
            accessibilityDescription: statusText
        )
        let status = NSMenuItem(title: statusText, action: nil, keyEquivalent: "")
        status.isEnabled = false
        menu.addItem(status)

        if ActivityCenter.shared.lastError != nil {
            let errorItem = NSMenuItem(
                title: "查看最近错误",
                action: #selector(showWindow),
                keyEquivalent: ""
            )
            errorItem.target = self
            menu.addItem(errorItem)
        }

        menu.addItem(.separator())
        let quitItem = NSMenuItem(
            title: "退出",
            action: #selector(NSApplication.terminate(_:)),
            keyEquivalent: "q"
        )
        quitItem.target = NSApp
        menu.addItem(quitItem)
        statusMenu = menu
    }
}
