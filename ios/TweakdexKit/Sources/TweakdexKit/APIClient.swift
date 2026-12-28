import Foundation

/// The Tweakdex `/api/v1` API, the same one the website uses. Every call carries the user's access
/// token as a bearer token; the server checks the private wall, the role and Postgres RLS again.
public struct APIClient: Sendable {
    private let config: TweakdexConfig
    private let transport: HTTPTransport
    private let auth: AuthClient

    public init(config: TweakdexConfig, transport: HTTPTransport, auth: AuthClient) {
        self.config = config
        self.transport = transport
        self.auth = auth
    }

    // MARK: - Catalogue

    public func searchApps(query: String? = nil, category: String? = nil, cursor: String? = nil, limit: Int = 24) async throws -> Page<AppSummary> {
        let (items, meta): ([AppSummary], [String: String?]?) = try await get("apps", query: [
            "q": query.flatMap { $0.isEmpty ? nil : $0 }, "category": category, "cursor": cursor, "limit": String(limit),
        ])
        return Page(items: items, next: meta?["next_cursor"] ?? nil)
    }

    public func app(slug: String) async throws -> AppDetail {
        let slug = try pathSegment(slug)
        return try await get("apps/\(slug)", query: [:]).0
    }

    public func versions(slug: String, cursor: String? = nil, limit: Int = 20) async throws -> Page<AppVersion> {
        let slug = try pathSegment(slug)
        let (items, meta): ([AppVersion], [String: String?]?) = try await get(
            "apps/\(slug)/versions", query: ["cursor": cursor, "limit": String(limit)])
        return Page(items: items, next: meta?["next_cursor"] ?? nil)
    }

    // MARK: - Library and update alerts

    public func me() async throws -> Profile { try await get("me", query: [:]).0 }

    public func library() async throws -> [AppSummary] { try await get("me/favorites", query: [:]).0 }

    public func save(appId: String) async throws {
        let id = try pathSegment(appId)
        _ = try await send("PUT", "me/favorites/\(id)", body: nil)
    }

    public func unsave(appId: String) async throws {
        let id = try pathSegment(appId)
        _ = try await send("DELETE", "me/favorites/\(id)", body: nil)
    }

    public func notifications(unreadOnly: Bool = false, before: String? = nil) async throws -> Page<NotificationItem> {
        let (items, meta): ([NotificationItem], [String: String?]?) = try await get(
            "me/notifications", query: ["unread": unreadOnly ? "1" : nil, "before": before])
        return Page(items: items, next: meta?["next_before"] ?? nil)
    }

    /// Marks the given notifications read, or all of them when `ids` is nil.
    public func markRead(ids: [String]? = nil) async throws {
        let object: [String: Any] = ids.map { ["ids": $0] } ?? [:]
        let body = try JSONSerialization.data(withJSONObject: object)
        _ = try await send("POST", "me/notifications/read", body: body)
    }

    // MARK: - Downloads

    /// Asks the server for a download. It checks the distribution gate and answers with a short-lived
    /// link (about five minutes) to the file. The app hands the link on; it never stores packages.
    public func downloadLink(artifactId: String) async throws -> URL {
        let id = try pathSegment(artifactId)
        let (_, response) = try await authorized(
            URLRequest(url: url("artifacts/\(id)/download", query: [:])), followRedirects: false)
        guard response.statusCode == 302 || response.statusCode == 303,
              let location = response.value(forHTTPHeaderField: "Location"), let link = URL(string: location),
              link.scheme == "https" || link.host == "localhost" || link.host == "127.0.0.1" else {
            throw TweakdexError.unexpectedResponse(response.statusCode)
        }
        return link
    }

    // MARK: - Plumbing

    private func get<T: Decodable>(_ path: String, query: [String: String?]) async throws -> (T, [String: String?]?) {
        let (data, _) = try await authorized(URLRequest(url: url(path, query: query)), followRedirects: true)
        let envelope = try JSON.decoder.decode(Envelope<T>.self, from: data)
        return (envelope.data, envelope.meta)
    }

    private func send(_ method: String, _ path: String, body: Data?) async throws -> Data {
        var request = URLRequest(url: url(path, query: [:]))
        request.httpMethod = method
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return try await authorized(request, followRedirects: false).0
    }

    /// Sends with the current access token. On 401 it refreshes the session once and retries.
    private func authorized(_ request: URLRequest, followRedirects: Bool) async throws -> (Data, HTTPURLResponse) {
        var request = request
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        var session = try await auth.validSession()
        for attempt in 0..<2 {
            request.setValue("Bearer \(session.accessToken)", forHTTPHeaderField: "Authorization")
            let (data, response) = try await transport.send(request, followRedirects: followRedirects)
            if response.statusCode == 401 && attempt == 0 {
                session = try await auth.refresh()
                continue
            }
            if (200..<400).contains(response.statusCode) { return (data, response) }
            if let error = try? JSON.decoder.decode(ErrorEnvelope.self, from: data) {
                throw TweakdexError.api(status: response.statusCode, code: error.error.code, message: error.error.message)
            }
            throw TweakdexError.unexpectedResponse(response.statusCode)
        }
        throw TweakdexError.notSignedIn
    }

    private func url(_ path: String, query: [String: String?]) -> URL {
        var components = URLComponents(url: config.apiBaseURL.appendingPathComponent("api/v1/" + path),
                                       resolvingAgainstBaseURL: false)!
        let items = query.compactMap { key, value in value.map { URLQueryItem(name: key, value: $0) } }
            .sorted { $0.name < $1.name }
        components.queryItems = items.isEmpty ? nil : items
        return components.url!
    }

    private func pathSegment(_ value: String) throws -> String {
        guard !value.isEmpty, value.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "-" }) else {
            throw TweakdexError.api(status: 400, code: "validation_failed", message: "Invalid identifier.")
        }
        return value
    }
}
