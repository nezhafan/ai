import AppBoxCore
import SwiftUI

@main
struct AppBoxApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @StateObject private var store = LibraryStore()

    var body: some Scene {
        WindowGroup("App 盒子") {
            AppBoxView(store: store)
                .frame(minWidth: 640, minHeight: 440)
        }
        .defaultSize(width: 820, height: 560)
    }
}
