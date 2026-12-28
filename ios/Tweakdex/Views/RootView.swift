import SwiftUI
import TweakdexKit

struct RootView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        switch model.phase {
        case .notConfigured:
            NotConfiguredView()
        case .signedOut:
            SignInView()
        case .signedIn:
            TabView {
                NavigationStack { CatalogueView() }
                    .tabItem { Label("Catalogue", systemImage: "square.grid.2x2") }
                NavigationStack { LibraryView() }
                    .tabItem { Label("Library", systemImage: "bookmark") }
                NavigationStack { UpdatesView() }
                    .tabItem { Label("Updates", systemImage: "bell") }
                    .badge(model.unreadCount)
                NavigationStack { SettingsView() }
                    .tabItem { Label("Settings", systemImage: "gear") }
            }
        }
    }
}

struct NotConfiguredView: View {
    var body: some View {
        ContentUnavailableView(
            "Not configured",
            systemImage: "wrench.and.screwdriver",
            description: Text("Set TWEAKDEX_API_BASE_URL, TWEAKDEX_SUPABASE_URL and TWEAKDEX_SUPABASE_PUBLISHABLE_KEY in Config.local.xcconfig, then build again.")
        )
    }
}

/// Shows an error from the API in one line, with a retry.
struct ErrorRow: View {
    let message: String
    let retry: () -> Void
    var body: some View {
        VStack(spacing: 8) {
            Text(message).foregroundStyle(.secondary).multilineTextAlignment(.center)
            Button("Try again", action: retry)
        }
        .frame(maxWidth: .infinity)
        .padding()
    }
}

struct RightsLabel: View {
    let status: RightsStatus
    var body: some View {
        Label(status.label, systemImage: status == .unverified ? "questionmark.shield" : "checkmark.shield")
            .font(.caption)
            .foregroundStyle(status == .unverified ? Color.secondary : Color.green)
    }
}

struct AppIcon: View {
    let url: String?
    var size: CGFloat = 44
    var body: some View {
        AsyncImage(url: url.flatMap(URL.init(string:))) { image in
            image.resizable().scaledToFill()
        } placeholder: {
            Image(systemName: "app.dashed").resizable().scaledToFit().padding(size / 5).foregroundStyle(.secondary)
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.22, style: .continuous))
    }
}
