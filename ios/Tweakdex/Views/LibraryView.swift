import SwiftUI
import TweakdexKit

struct LibraryView: View {
    @EnvironmentObject private var model: AppModel
    @State private var apps: [AppSummary] = []
    @State private var error: String?

    var body: some View {
        List {
            ForEach(apps) { app in NavigationLink(value: app.slug) { AppRow(app: app) } }
            if let error { ErrorRow(message: error) { Task { await load() } } }
            else if apps.isEmpty { Text("Apps you save show up here.").foregroundStyle(.secondary) }
        }
        .navigationTitle("Library")
        .navigationDestination(for: String.self) { slug in AppDetailView(slug: slug) }
        .refreshable { await load() }
        .task { await load() }
    }

    private func load() async {
        guard let api = model.api else { return }
        do {
            apps = try await api.library()
            error = nil
        } catch {
            self.error = AppModel.describe(error)
        }
    }
}
