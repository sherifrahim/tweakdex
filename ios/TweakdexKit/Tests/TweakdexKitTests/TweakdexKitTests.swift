import Foundation
import XCTest
@testable import TweakdexKit

/// A transport that answers from a handler and records every request.
final class MockTransport: HTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private(set) var requests: [URLRequest] = []
    var handler: (URLRequest) -> (Int, [String: String], Data)

    init(handler: @escaping (URLRequest) -> (Int, [String: String], Data)) { self.handler = handler }

    func send(_ request: URLRequest, followRedirects: Bool) async throws -> (Data, HTTPURLResponse) {
        lock.withLock { requests.append(request) }
        let (status, headers, body) = handler(request)
        return (body, HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: headers)!)
    }
}

let config = TweakdexConfig(apiBaseURL: URL(string: "https://tweakdex.example")!,
                            supabaseURL: URL(string: "https://project.supabase.example")!,
                            supabasePublishableKey: "sb_publishable_test")

func session(token: String = "access-1", expiresIn: TimeInterval = 3600) -> AuthSession {
    AuthSession(accessToken: token, refreshToken: "refresh-1", expiresAt: Date().addingTimeInterval(expiresIn),
                user: AuthUser(id: "u1", email: "me@example.com"))
}

func json(_ text: String) -> Data { Data(text.utf8) }

final class PKCETests: XCTestCase {
    func testChallengeIsBase64URLOfSHA256() {
        XCTAssertEqual(PKCE.challenge(for: "dBjftJeZ4CVP-mJ92K9mXGxDYZSJ6eISCRDn-HqqUHM"),
                       "LIFccKRimHmgto9R5ZRJOvpIjC-PphNVdDnXbeFSBcw")
    }

    func testGeneratedVerifiersAreLongAndUnique() {
        let a = PKCE.generate(), b = PKCE.generate()
        XCTAssertEqual(a.verifier.count, 64)
        XCTAssertNotEqual(a.verifier, b.verifier)
        XCTAssertFalse(a.challenge.contains("="))
    }
}

final class ConfigTests: XCTestCase {
    func testReadsInfoPlistValuesAndRejectsPlainHTTP() {
        let good: [String: Any] = ["TWEAKDEX_API_BASE_URL": "https://tweakdex.example",
                                   "TWEAKDEX_SUPABASE_URL": "https://p.supabase.co",
                                   "TWEAKDEX_SUPABASE_PUBLISHABLE_KEY": "sb_publishable_x"]
        XCTAssertNotNil(TweakdexConfig(infoDictionary: good))
        var bad = good
        bad["TWEAKDEX_API_BASE_URL"] = "http://tweakdex.example"
        XCTAssertNil(TweakdexConfig(infoDictionary: bad))
        XCTAssertNil(TweakdexConfig(infoDictionary: [:]))
    }
}

final class AuthClientTests: XCTestCase {
    func testAuthorizeURLCarriesTheChallenge() async {
        let auth = AuthClient(config: config, transport: MockTransport { _ in (200, [:], Data()) }, store: InMemoryTokenStore())
        let url = await auth.authorizeURL(provider: "github")
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems!
        XCTAssertEqual(url.path, "/auth/v1/authorize")
        XCTAssertEqual(items.first { $0.name == "provider" }?.value, "github")
        XCTAssertEqual(items.first { $0.name == "code_challenge_method" }?.value, "s256")
        XCTAssertEqual(items.first { $0.name == "redirect_to" }?.value, "tweakdex://auth-callback")
    }

    func testCallbackExchangesTheCodeWithTheVerifier() async throws {
        let transport = MockTransport { request in
            XCTAssertEqual(request.url?.query, "grant_type=pkce")
            XCTAssertEqual(request.value(forHTTPHeaderField: "apikey"), "sb_publishable_test")
            return (200, [:], json(#"{"access_token":"a","refresh_token":"r","expires_in":3600,"user":{"id":"u1","email":"me@example.com"}}"#))
        }
        let store = InMemoryTokenStore()
        let auth = AuthClient(config: config, transport: transport, store: store)
        let start = await auth.authorizeURL(provider: "github")
        let challenge = URLComponents(url: start, resolvingAgainstBaseURL: false)!.queryItems!.first { $0.name == "code_challenge" }!.value!

        let signedIn = try await auth.handleCallback(URL(string: "tweakdex://auth-callback?code=abc")!)
        XCTAssertEqual(signedIn.user.email, "me@example.com")
        XCTAssertEqual(store.load()?.accessToken, "a")
        let body = try JSONSerialization.jsonObject(with: transport.requests[0].httpBody!) as! [String: String]
        XCTAssertEqual(body["auth_code"], "abc")
        XCTAssertEqual(PKCE.challenge(for: body["code_verifier"]!), challenge)

        // The verifier is single use: replaying the link fails.
        do {
            try await auth.handleCallback(URL(string: "tweakdex://auth-callback?code=abc")!)
            XCTFail("expected a failure")
        } catch TweakdexError.invalidCallback {}
    }

    func testCallbacksFromElsewhereOrWithErrorsAreRefused() async {
        let auth = AuthClient(config: config, transport: MockTransport { _ in (200, [:], Data()) }, store: InMemoryTokenStore())
        _ = await auth.authorizeURL(provider: "github")
        for link in ["https://evil.example/auth-callback?code=x", "tweakdex://other?code=x",
                     "tweakdex://auth-callback?error_description=Access%20denied", "tweakdex://auth-callback"] {
            do {
                try await auth.handleCallback(URL(string: link)!)
                XCTFail("accepted \(link)")
            } catch {}
        }
    }

    func testMagicLinkNeverCreatesAccounts() async throws {
        let transport = MockTransport { _ in (200, [:], json("{}")) }
        let auth = AuthClient(config: config, transport: transport, store: InMemoryTokenStore())
        try await auth.sendMagicLink(email: "  Me@Example.com ")
        let body = try JSONSerialization.jsonObject(with: transport.requests[0].httpBody!) as! [String: Any]
        XCTAssertEqual(body["create_user"] as? Bool, false)
        XCTAssertEqual(body["email"] as? String, "me@example.com")
        XCTAssertEqual(transport.requests[0].url?.path, "/auth/v1/otp")
    }

    func testRevokedRefreshTokenSignsOut() async {
        let store = InMemoryTokenStore(session(expiresIn: -10))
        let auth = AuthClient(config: config, transport: MockTransport { _ in (400, [:], json(#"{"msg":"Invalid Refresh Token"}"#)) }, store: store)
        do {
            _ = try await auth.validSession()
            XCTFail("expected notSignedIn")
        } catch TweakdexError.notSignedIn {
            XCTAssertNil(store.load())
        } catch {
            XCTFail("unexpected \(error)")
        }
    }
}

final class APIClientTests: XCTestCase {
    func testDecodesTheCatalogueEnvelopeAndSendsTheBearerToken() async throws {
        let transport = MockTransport { request in
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer access-1")
            XCTAssertEqual(request.url?.absoluteString, "https://tweakdex.example/api/v1/apps?limit=24&q=utm")
            return (200, [:], json(#"""
            {"data":[{"id":"1","slug":"utm","name":"UTM","subtitle":null,"developer_name":"UTM","icon_url":null,
              "rights_status":"open_source","is_featured":false,"updated_at":"2026-12-27T00:00:00Z","rank":0.5}],
             "meta":{"next_cursor":"abc"}}
            """#))
        }
        let auth = AuthClient(config: config, transport: transport, store: InMemoryTokenStore(session()))
        let page = try await APIClient(config: config, transport: transport, auth: auth).searchApps(query: "utm")
        XCTAssertEqual(page.items.first?.rightsStatus, .openSource)
        XCTAssertEqual(page.next, "abc")
    }

    func testDecodesAnAppProfile() async throws {
        let transport = MockTransport { _ in
            (200, [:], json(#"""
            {"data":{"id":"1","slug":"utm","name":"UTM","subtitle":null,"description":"VMs","developer_name":"UTM",
              "bundle_id":"com.utmapp.UTM","homepage_url":null,"source_code_url":"https://github.com/utmapp/UTM",
              "license_spdx":"Apache-2.0","icon_url":null,"rights_status":"open_source","rights_verified_at":"2026-12-27T00:00:00Z",
              "is_featured":false,"updated_at":"2026-12-27T00:00:00Z","categories":[{"slug":"utilities","name":"Utilities"}],
              "versions":[{"id":"v1","version":"4.6.4","build":"","min_os_version":"14.0","release_notes":null,
                "released_at":null,"created_at":"2026-12-27T00:00:00Z","artifacts":[{"id":"a1","sha256":"\#(String(repeating: "a", count: 64))",
                "size_bytes":10,"origin":"repository","status":"published","rights_status":"open_source","bundle_id":"com.utmapp.UTM",
                "version":"4.6.4","build":null,"min_os_version":null,"team_id":null,"signing_identity":null,"is_encrypted":false,
                "inspected_at":null,"scans":[],"downloadable":false}]}],
              "versionsNextCursor":null,"repositoryCount":1}}
            """#))
        }
        let auth = AuthClient(config: config, transport: transport, store: InMemoryTokenStore(session()))
        let app = try await APIClient(config: config, transport: transport, auth: auth).app(slug: "utm")
        XCTAssertEqual(app.versions.first?.artifacts.first?.downloadable, false)
        XCTAssertEqual(app.repositoryCount, 1)
    }

    func testRefreshesOnceOn401ThenRetries() async throws {
        var calls = 0
        let transport = MockTransport { request in
            if request.url?.path == "/auth/v1/token" {
                return (200, [:], json(#"{"access_token":"access-2","refresh_token":"refresh-2","expires_in":3600,"user":{"id":"u1","email":null}}"#))
            }
            calls += 1
            if request.value(forHTTPHeaderField: "Authorization") == "Bearer access-1" {
                return (401, [:], json(#"{"error":{"code":"unauthenticated","message":"Sign in to continue."}}"#))
            }
            return (200, [:], json(#"{"data":[]}"#))
        }
        let store = InMemoryTokenStore(session())
        let auth = AuthClient(config: config, transport: transport, store: store)
        let items = try await APIClient(config: config, transport: transport, auth: auth).library()
        XCTAssertTrue(items.isEmpty)
        XCTAssertEqual(calls, 2)
        XCTAssertEqual(store.load()?.accessToken, "access-2")
    }

    func testSurfacesTheServersErrorMessage() async {
        let transport = MockTransport { _ in
            (403, [:], json(#"{"error":{"code":"forbidden","message":"This account does not have access."}}"#))
        }
        let auth = AuthClient(config: config, transport: transport, store: InMemoryTokenStore(session()))
        do {
            _ = try await APIClient(config: config, transport: transport, auth: auth).library()
            XCTFail("expected an error")
        } catch let error as TweakdexError {
            XCTAssertEqual(error, .api(status: 403, code: "forbidden", message: "This account does not have access."))
        } catch {
            XCTFail("unexpected \(error)")
        }
    }

    func testDownloadLinkComesFromTheRedirectAndMustBeHTTPS() async throws {
        let transport = MockTransport { _ in (302, ["Location": "https://bucket.example/packages/aa/x.ipa?X-Amz-Expires=300"], Data()) }
        let auth = AuthClient(config: config, transport: transport, store: InMemoryTokenStore(session()))
        let api = APIClient(config: config, transport: transport, auth: auth)
        let link = try await api.downloadLink(artifactId: "00000000-0000-4000-8000-000000000001")
        XCTAssertEqual(link.host, "bucket.example")

        transport.handler = { _ in (302, ["Location": "http://bucket.example/x.ipa"], Data()) }
        do {
            _ = try await api.downloadLink(artifactId: "00000000-0000-4000-8000-000000000001")
            XCTFail("accepted a plain HTTP link")
        } catch {}
    }

    func testRejectsPathInjection() async {
        let transport = MockTransport { _ in (200, [:], json(#"{"data":[]}"#)) }
        let auth = AuthClient(config: config, transport: transport, store: InMemoryTokenStore(session()))
        do {
            _ = try await APIClient(config: config, transport: transport, auth: auth).app(slug: "../admin")
            XCTFail("accepted a path")
        } catch {}
        XCTAssertTrue(transport.requests.isEmpty)
    }
}
