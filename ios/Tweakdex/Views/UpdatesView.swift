import SwiftUI
import TweakdexKit

struct UpdatesView: View {
    @EnvironmentObject private var model: AppModel
    @State private var alerts: [NotificationItem] = []
    @State private var error: String?

    var body: some View {
        List {
            ForEach(alerts) { alert in
                if let app = alert.app {
                    NavigationLink(value: app.slug) {
                        VStack(alignment: .leading) {
                            Text(app.name).font(.headline).fontWeight(alert.readAt == nil ? .bold : .regular)
                            Text("Version \(alert.version?.version ?? "") is available").font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                }
            }
            if let error { ErrorRow(message: error) { Task { await load() } } }
            else if alerts.isEmpty { Text("New versions of apps in your library show up here.").foregroundStyle(.secondary) }
        }
        .navigationTitle("Updates")
        .navigationDestination(for: String.self) { slug in AppDetailView(slug: slug) }
        .toolbar {
            if alerts.contains(where: { $0.readAt == nil }) {
                Button("Mark all read") { Task { await markAllRead() } }
            }
        }
        .refreshable { await load() }
        .task { await load() }
    }

    private func load() async {
        guard let api = model.api else { return }
        do {
            alerts = try await api.notifications().items
            error = nil
            await model.refreshBadge()
        } catch {
            self.error = AppModel.describe(error)
        }
    }

    private func markAllRead() async {
        guard let api = model.api else { return }
        try? await api.markRead()
        await load()
    }
}
