import SwiftUI
import TweakdexKit

struct CatalogueView: View {
    @EnvironmentObject private var model: AppModel
    @State private var query = ""
    @State private var apps: [AppSummary] = []
    @State private var next: String?
    @State private var error: String?
    @State private var loading = false

    var body: some View {
        List {
            ForEach(apps) { app in
                NavigationLink(value: app.slug) { AppRow(app: app) }
            }
            if let error {
                ErrorRow(message: error) { Task { await load(reset: true) } }
            } else if next != nil {
                ProgressView().frame(maxWidth: .infinity).task { await load(reset: false) }
            } else if apps.isEmpty && !loading {
                Text("No apps found.").foregroundStyle(.secondary)
            }
        }
        .navigationTitle("Catalogue")
        .navigationDestination(for: String.self) { slug in AppDetailView(slug: slug) }
        .searchable(text: $query, prompt: "Search apps")
        .onSubmit(of: .search) { Task { await load(reset: true) } }
        .refreshable { await load(reset: true) }
        .task { if apps.isEmpty { await load(reset: true) } }
    }

    private func load(reset: Bool) async {
        guard let api = model.api, !loading else { return }
        loading = true
        defer { loading = false }
        do {
            let page = try await api.searchApps(query: query, cursor: reset ? nil : next)
            apps = reset ? page.items : apps + page.items
            next = page.next
            error = nil
        } catch {
            self.error = AppModel.describe(error)
        }
    }
}

struct AppRow: View {
    let app: AppSummary
    var body: some View {
        HStack(spacing: 12) {
            AppIcon(url: app.iconUrl)
            VStack(alignment: .leading, spacing: 2) {
                Text(app.name).font(.headline)
                if let subtitle = app.subtitle { Text(subtitle).font(.subheadline).foregroundStyle(.secondary).lineLimit(1) }
                RightsLabel(status: app.rightsStatus)
            }
        }
    }
}
