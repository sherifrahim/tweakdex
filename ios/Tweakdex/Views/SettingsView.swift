import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        Form {
            if case let .signedIn(email) = model.phase {
                Section("Account") { Text(email ?? "Signed in") }
            }
            Section {
                Button("Turn on update alerts") { Task { await model.enableUpdateAlerts() } }
            } footer: {
                Text("Checks for new versions of apps in your library a few times a day and notifies you.")
            }
            Section {
                Button("Sign out", role: .destructive) { Task { await model.signOut() } }
            }
        }
        .navigationTitle("Settings")
    }
}
