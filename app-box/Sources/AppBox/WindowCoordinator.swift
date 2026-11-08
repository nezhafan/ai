import AppKit
import SwiftUI

extension Notification.Name {
    static let appBoxWindowDidShow = Notification.Name("AppBoxWindowDidShow")
}

@MainActor
final class WindowCoordinator {
    static let shared = WindowCoordinator()
    private var window: NSWindow?

    private init() {}

    func capture(_ window: NSWindow?) {
        window?.isReleasedWhenClosed = false
        self.window = window
    }

    func show() {
        NSApp.activate(ignoringOtherApps: true)
        if let window {
            if window.isMiniaturized {
                window.deminiaturize(nil)
            }
            window.makeKeyAndOrderFront(nil)
            NotificationCenter.default.post(name: .appBoxWindowDidShow, object: nil)
            return
        }
        if let window = NSApp.windows.first(where: { $0.canBecomeMain }) {
            self.window = window
            window.makeKeyAndOrderFront(nil)
            NotificationCenter.default.post(name: .appBoxWindowDidShow, object: nil)
            return
        }
        NSApp.sendAction(Selector(("newWindow:")), to: nil, from: nil)
    }

    func toggleVisibility() {
        if let window, window.isVisible {
            window.orderOut(nil)
        } else {
            show()
        }
    }
}

struct WindowAccessor: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        DispatchQueue.main.async {
            WindowCoordinator.shared.capture(view.window)
        }
        return view
    }

    func updateNSView(_ nsView: NSView, context: Context) {
        DispatchQueue.main.async {
            WindowCoordinator.shared.capture(nsView.window)
        }
    }
}
