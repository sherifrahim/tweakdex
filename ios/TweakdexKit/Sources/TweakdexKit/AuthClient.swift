import Foundation

/// Supabase Auth with PKCE, talking to its REST API directly (no SDK).
///
/// Two ways in: an emailed sign-in link, or "Continue with GitHub" in an ASWebAuthenticationSession.
/// Both end at the redirect URL with `?code=...`, which is exchanged together with the verifier that only
/// this device holds. The site's private wall (ALLOWED_EMAILS) still decides whether the account sees
/// anything: a valid session for an account that is not listed gets 403 from every API route.
public actor AuthClient {
    private let config: TweakdexConfig
    private let transport: HTTPTransport
    private let store: TokenStore
    private var pending: PKCE?
    private var refreshing: Task<AuthSession, Error>?

    public init(config: TweakdexConfig, transport: HTTPTransport, store: TokenStore) {
        self.config = config
        self.transport = transport
        self.store = store
    }

    public var currentSession: AuthSession? { store.load() }

    /// Sends a sign-in link to an existing account. Never creates accounts.
    public func sendMagicLink(email: String) async throws {
        let pkce = PKCE.generate()
        pending = pkce
        var components = URLComponents(url: endpoint("otp"), resolvingAgainstBaseURL: false)!
        components.queryItems = [URLQueryItem(name: "redirect_to", value: config.redirectURL.absoluteString)]
        let body: [String: Any] = [
            "email": email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
            "create_user": false,
            "code_challenge": pkce.challenge,
            "code_challenge_method": "s256",
        ]
        _ = try await post(components.url!, json: body)
    }

    /// The URL to open in an ASWebAuthenticationSession for an OAuth provider such as "github".
    public func authorizeURL(provider: String) -> URL {
        let pkce = PKCE.generate()
        pending = pkce
        var components = URLComponents(url: endpoint("authorize"), resolvingAgainstBaseURL: false)!
        components.queryItems = [
            URLQueryItem(name: "provider", value: provider),
            URLQueryItem(name: "redirect_to", value: config.redirectURL.absoluteString),
            URLQueryItem(name: "code_challenge", value: pkce.challenge),
            URLQueryItem(name: "code_challenge_method", value: "s256"),
        ]
        return components.url!
    }

    /// Finishes sign-in from the redirect URL. Accepts only our own redirect, with a code, while a
    /// sign-in started on this device is pending.
    @discardableResult
    public func handleCallback(_ url: URL) async throws -> AuthSession {
        guard url.scheme == config.redirectURL.scheme, url.host == config.redirectURL.host else {
            throw TweakdexError.invalidCallback("unexpected address")
        }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if let description = items.first(where: { $0.name == "error_description" })?.value {
            throw TweakdexError.invalidCallback(description)
        }
        guard let code = items.first(where: { $0.name == "code" })?.value, !code.isEmpty else {
            throw TweakdexError.invalidCallback("no code in the link")
        }
        guard let pkce = pending else { throw TweakdexError.invalidCallback("open the link on the device that asked for it") }
        pending = nil
        var components = URLComponents(url: endpoint("token"), resolvingAgainstBaseURL: false)!
        components.queryItems = [URLQueryItem(name: "grant_type", value: "pkce")]
        let data = try await post(components.url!, json: ["auth_code": code, "code_verifier": pkce.verifier])
        let session = try Self.decodeSession(data)
        store.save(session)
        return session
    }

    /// A session whose access token is valid for at least another minute, refreshing it when needed.
    public func validSession(now: Date = Date()) async throws -> AuthSession {
        guard let session = store.load() else { throw TweakdexError.notSignedIn }
        if !session.expires(within: 60, now: now) { return session }
        return try await refresh()
    }

    /// Exchanges the refresh token for a new session. Concurrent callers share one request.
    public func refresh() async throws -> AuthSession {
        if let refreshing { return try await refreshing.value }
        guard let session = store.load() else { throw TweakdexError.notSignedIn }
        let task = Task { () throws -> AuthSession in
            var components = URLComponents(url: endpoint("token"), resolvingAgainstBaseURL: false)!
            components.queryItems = [URLQueryItem(name: "grant_type", value: "refresh_token")]
            do {
                let data = try await post(components.url!, json: ["refresh_token": session.refreshToken])
                let next = try Self.decodeSession(data)
                store.save(next)
                return next
            } catch TweakdexError.api(let status, _, _) where status == 400 || status == 401 {
                store.clear()  // the refresh token was revoked or reused: sign in again
                throw TweakdexError.notSignedIn
            }
        }
        refreshing = task
        defer { refreshing = nil }
        return try await task.value
    }

    public func signOut() async {
        if let session = store.load() {
            var request = URLRequest(url: endpoint("logout"))
            request.httpMethod = "POST"
            request.setValue(config.supabasePublishableKey, forHTTPHeaderField: "apikey")
            request.setValue("Bearer \(session.accessToken)", forHTTPHeaderField: "Authorization")
            _ = try? await transport.send(request, followRedirects: false)
        }
        store.clear()
        pending = nil
    }

    // MARK: - Helpers

    private func endpoint(_ path: String) -> URL {
        config.supabaseURL.appendingPathComponent("auth/v1").appendingPathComponent(path)
    }

    private func post(_ url: URL, json: [String: Any]) async throws -> Data {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(config.supabasePublishableKey, forHTTPHeaderField: "apikey")
        request.httpBody = try JSONSerialization.data(withJSONObject: json)
        let (data, response) = try await transport.send(request, followRedirects: false)
        guard (200..<300).contains(response.statusCode) else {
            let message = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])
                .flatMap { ($0["msg"] ?? $0["error_description"] ?? $0["message"]) as? String } ?? "Sign-in failed."
            throw TweakdexError.api(status: response.statusCode, code: "auth_error", message: message)
        }
        return data
    }

    static func decodeSession(_ data: Data, now: Date = Date()) throws -> AuthSession {
        struct Raw: Decodable {
            let accessToken: String
            let refreshToken: String
            let expiresIn: Double?
            let expiresAt: Double?
            let user: AuthUser
        }
        let raw = try JSON.decoder.decode(Raw.self, from: data)
        let expiry = raw.expiresAt.map { Date(timeIntervalSince1970: $0) }
            ?? now.addingTimeInterval(raw.expiresIn ?? 3600)
        return AuthSession(accessToken: raw.accessToken, refreshToken: raw.refreshToken, expiresAt: expiry, user: raw.user)
    }
}
