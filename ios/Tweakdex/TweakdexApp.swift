import BackgroundTasks
import SwiftUI
import TweakdexKit
import UserNotifications

@main
struct TweakdexApp: App {
    @StateObject private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model)
                .onOpenURL { url in Task { await model.handleCallback(url) } }
        }
        .backgroundTask(.appRefresh(AppModel.refreshTaskID)) {
            await AppModel.backgroundCheck()
        }
    }
}
