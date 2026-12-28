import AuthenticationServices
import SwiftUI

struct SignInView: View {
    @EnvironmentObject private var model: AppModel
    @State private var email = ""
    @State private var sending = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Email", text: $email)
                        .textContentType(.emailAddress)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button {
                        sending = true
                        Task { await model.sendMagicLink(email: email); sending = false }
                    } label: {
                        if sending { ProgressView() } else { Text("Email me a sign-in link") }
                    }
                    .disabled(sending || !email.contains("@"))
                } footer: {
                    Text("Only accounts already allowed on the site can sign in.")
                }
                Section {
                    Button("Continue with GitHub") {
                        Task { await model.signInWithGitHub(anchor: Self.anchor()) }
                    }
                }
                if let message = model.message {
                    Section { Text(message).foregroundStyle(.secondary) }
                }
            }
            .navigationTitle("Tweakdex")
        }
    }

    static func anchor() -> ASPresentationAnchor {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.flatMap(\.windows).first(where: \.isKeyWindow) ?? ASPresentationAnchor()
    }
}
