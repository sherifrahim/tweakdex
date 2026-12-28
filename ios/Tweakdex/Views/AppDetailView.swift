import SwiftUI
import TweakdexKit

struct AppDetailView: View {
    @EnvironmentObject private var model: AppModel
    let slug: String
    @State private var app: AppDetail?
    @State private var olderVersions: [AppVersion] = []
    @State private var nextCursor: String?
    @State private var saved = false
    @State private var error: String?
    @State private var downloadLink: DownloadLink?

    var body: some View {
        Group {
            if let app {
                List {
                    header(app)
                    if let description = app.description {
                        Section("About") { Text(description) }
                    }
                    Section("Versions") {
                        ForEach(app.versions + olderVersions) { version in VersionRow(version: version) { artifact in
                            Task { await download(artifact) }
                        } }
                        if nextCursor != nil {
                            Button("Older versions") { Task { await loadOlder() } }
                        }
                    }
                    Section("Details") {
                        LabeledContent("Developer", value: app.developerName ?? "Unknown")
                        LabeledContent("Bundle ID", value: app.bundleId)
                        LabeledContent("Licence", value: app.licenseSpdx ?? "Not stated")
                        if let source = app.sourceCodeUrl.flatMap(URL.init(string:)) { Link("Source code", destination: source) }
                    }
                }
            } else if let error {
                ErrorRow(message: error) { Task { await load() } }
            } else {
                ProgressView()
            }
        }
        .navigationTitle(app?.name ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .sheet(item: $downloadLink) { link in
            VStack(spacing: 12) {
                Text("This link works for about five minutes.").foregroundStyle(.secondary)
                ShareLink(item: link.url) { Label("Share the package link", systemImage: "square.and.arrow.up") }
            }
            .padding()
            .presentationDetents([.medium])
        }
    }

    private func header(_ app: AppDetail) -> some View {
        Section {
            HStack(spacing: 16) {
                AppIcon(url: app.iconUrl, size: 72)
                VStack(alignment: .leading, spacing: 4) {
                    Text(app.name).font(.title2.bold())
                    if let subtitle = app.subtitle { Text(subtitle).foregroundStyle(.secondary) }
                    RightsLabel(status: app.rightsStatus)
                }
            }
            Button(saved ? "Remove from library" : "Save to library") { Task { await toggleSave(app) } }
        }
    }

    private func load() async {
        guard let api = model.api else { return }
        do {
            let detail = try await api.app(slug: slug)
            app = detail
            nextCursor = detail.versionsNextCursor
            saved = (try? await api.library().contains { $0.id == detail.id }) ?? false
            error = nil
        } catch {
            self.error = AppModel.describe(error)
        }
    }

    private func loadOlder() async {
        guard let api = model.api, let cursor = nextCursor else { return }
        if let page = try? await api.versions(slug: slug, cursor: cursor) {
            olderVersions += page.items
            nextCursor = page.next
        }
    }

    private func toggleSave(_ app: AppDetail) async {
        guard let api = model.api else { return }
        do {
            if saved { try await api.unsave(appId: app.id) } else { try await api.save(appId: app.id) }
            saved.toggle()
        } catch {
            self.error = AppModel.describe(error)
        }
    }

    private func download(_ artifact: ArtifactSummary) async {
        guard let api = model.api else { return }
        do {
            downloadLink = DownloadLink(url: try await api.downloadLink(artifactId: artifact.id))
        } catch {
            self.error = AppModel.describe(error)
        }
    }
}

struct VersionRow: View {
    let version: AppVersion
    let onGet: (ArtifactSummary) -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(version.version).font(.headline)
                if !version.build.isEmpty { Text("(\(version.build))").foregroundStyle(.secondary) }
                Spacer()
                if let artifact = version.artifacts.first(where: \.downloadable) {
                    Button("Get") { onGet(artifact) }.buttonStyle(.borderedProminent)
                }
            }
            if let minOS = version.minOsVersion { Text("iOS \(minOS) or later").font(.caption).foregroundStyle(.secondary) }
            if let notes = version.releaseNotes { Text(notes).font(.callout).foregroundStyle(.secondary).lineLimit(4) }
        }
    }
}

/// A short-lived package link, shown once in a sheet.
struct DownloadLink: Identifiable {
    let url: URL
    var id: String { url.absoluteString }
}
