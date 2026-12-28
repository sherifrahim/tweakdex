import AuthenticationServices
import BackgroundTasks
import Foundation
import SwiftUI
import TweakdexKit
import UserNotifications

/// App-wide state: configuration, the signed-in session and the API client.
@MainActor
final class AppModel: ObservableObject {
    static let refreshTaskID = "app.tweakdex.refresh"

    enum Phase: Equatable { case notConfigured, signedOut, signedIn(email: String?) }

    @Published private(set) var phase: Phase = .notConfigured
    @Published var message: String?
    @Published var unreadCount = 0

    let config: TweakdexConfig?
    private(set) var auth: AuthClient?
    private(set) var api: APIClient?
    /// Kept alive while the GitHub sign-in sheet is open; the system drops an unreferenced session.
    private var webSession: ASWebAuthenticationSession?
    private var anchorProvider: AnchorProvider?

    init() {
        config = TweakdexConfig(infoDictionary: Bundle.main.infoDictionary ?? [:])
        guard let config else { return }
        let transport = URLSessionTransport()
        let auth = AuthClient(config: config, transport: transport, store: KeychainTokenStore())
        self.auth = auth
        self.api = APIClient(config: config, transport: transport, auth: auth)
        Task { await refreshPhase() }
    }

    func refreshPhase() async {
        guard let auth else { phase = .notConfigured; return }
        if let session = await auth.currentSession {
            phase = .signedIn(email: session.user.email)
            await refreshBadge()
        } else {
            phase = .signedOut
        }
    }

    func sendMagicLink(email: String) async {
        guard let auth else { return }
        do {
            try await auth.sendMagicLink(email: email)
            message = "Check your email for a sign-in link, then open it on this device."
        } catch {
            message = Self.describe(error)
        }
    }

    func signInWithGitHub(anchor: ASPresentationAnchor) async {
        guard let auth, let config else { return }
        let start = await auth.authorizeURL(provider: "github")
        do {
            let callback: URL = try await withCheckedThrowingContinuation { continuation in
                let session = ASWebAuthenticationSession(url: start, callbackURLScheme: config.redirectURL.scheme) { url, error in
                    if let url { continuation.resume(returning: url) } else {
                        continuation.resume(throwing: error ?? TweakdexError.invalidCallback("cancelled"))
                    }
                }
                let provider = AnchorProvider(anchor: anchor)
                session.presentationContextProvider = provider
                session.prefersEphemeralWebBrowserSession = true
                self.anchorProvider = provider
                self.webSession = session
                session.start()
            }
            webSession = nil
            anchorProvider = nil
            await handleCallback(callback)
        } catch {
            webSession = nil
            anchorProvider = nil
            if (error as? ASWebAuthenticationSessionError)?.code != .canceledLogin { message = Self.describe(error) }
        }
    }

    func handleCallback(_ url: URL) async {
        guard let auth else { return }
        do {
            try await auth.handleCallback(url)
            message = nil
            await refreshPhase()
        } catch {
            message = Self.describe(error)
        }
    }

    func signOut() async {
        await auth?.signOut()
        unreadCount = 0
        await refreshPhase()
    }

    func refreshBadge() async {
        guard let api else { return }
        unreadCount = (try? await UpdateChecker(api: api).unreadCount()) ?? unreadCount
    }

    /// Ask once for permission to show update alerts, and schedule the background check.
    func enableUpdateAlerts() async {
        _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge])
        Self.scheduleRefresh()
    }

    static func scheduleRefresh() {
        let request = BGAppRefreshTaskRequest(identifier: refreshTaskID)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 4 * 60 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }

    /// Runs in the background: posts one local notification per new update alert.
    nonisolated static func backgroundCheck() async {
        await MainActor.run { scheduleRefresh() }
        guard let config = TweakdexConfig(infoDictionary: Bundle.main.infoDictionary ?? [:]) else { return }
        let transport = URLSessionTransport()
        let auth = AuthClient(config: config, transport: transport, store: KeychainTokenStore())
        let api = APIClient(config: config, transport: transport, auth: auth)
        guard let alerts = try? await UpdateChecker(api: api).newAlerts() else { return }
        for alert in alerts.prefix(5) {
            let content = UNMutableNotificationContent()
            content.title = alert.app?.name ?? "Update"
            content.body = "Version \(alert.version?.version ?? "") is available."
            content.userInfo = ["slug": alert.app?.slug ?? ""]
            try? await UNUserNotificationCenter.current().add(
                UNNotificationRequest(identifier: alert.id, content: content, trigger: nil))
        }
    }

    static func describe(_ error: Error) -> String {
        (error as? TweakdexError)?.userMessage ?? error.localizedDescription
    }
}

final class AnchorProvider: NSObject, ASWebAuthenticationPresentationContextProviding {
    let anchor: ASPresentationAnchor
    init(anchor: ASPresentationAnchor) { self.anchor = anchor }
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { anchor }
}
