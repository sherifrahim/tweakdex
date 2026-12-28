import Foundation

/// Where the app talks to. All three values are public: the site's address, the Supabase project URL
/// and its publishable key. No secret is ever compiled into the app.
public struct TweakdexConfig: Sendable, Equatable {
    public var apiBaseURL: URL
    public var supabaseURL: URL
    public var supabasePublishableKey: String
    /// Must be listed in Supabase > Authentication > URL Configuration > Redirect URLs.
    public var redirectURL: URL

    public init(apiBaseURL: URL, supabaseURL: URL, supabasePublishableKey: String,
                redirectURL: URL = URL(string: "tweakdex://auth-callback")!) {
        self.apiBaseURL = apiBaseURL
        self.supabaseURL = supabaseURL
        self.supabasePublishableKey = supabasePublishableKey
        self.redirectURL = redirectURL
    }

    /// Reads TWEAKDEX_API_BASE_URL, TWEAKDEX_SUPABASE_URL and TWEAKDEX_SUPABASE_PUBLISHABLE_KEY from an
    /// Info.plist dictionary. Returns nil when any is missing, so the app can show a setup screen.
    public init?(infoDictionary: [String: Any]) {
        func url(_ key: String) -> URL? {
            guard let raw = infoDictionary[key] as? String, !raw.isEmpty,
                  let url = URL(string: raw), url.scheme == "https" || url.host == "localhost" else { return nil }
            return url
        }
        guard let api = url("TWEAKDEX_API_BASE_URL"), let supabase = url("TWEAKDEX_SUPABASE_URL"),
              let key = infoDictionary["TWEAKDEX_SUPABASE_PUBLISHABLE_KEY"] as? String, !key.isEmpty else { return nil }
        self.init(apiBaseURL: api, supabaseURL: supabase, supabasePublishableKey: key)
    }
}
