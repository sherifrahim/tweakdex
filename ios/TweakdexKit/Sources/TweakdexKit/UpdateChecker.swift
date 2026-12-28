import Foundation

/// Finds update alerts the user has not been told about yet, for a local notification or a badge.
/// The server creates an alert when a new version of a saved app is published (milestone 8).
public struct UpdateChecker: Sendable {
    private let api: APIClient
    private let defaults: UserDefaults
    private let key = "tweakdex.lastAlertedNotificationAt"

    public init(api: APIClient, defaults: UserDefaults = .standard) {
        self.api = api
        self.defaults = defaults
    }

    /// Unread alerts newer than the last one announced. Records the newest so each is announced once.
    public func newAlerts() async throws -> [NotificationItem] {
        let unread = try await api.notifications(unreadOnly: true).items
        let last = defaults.string(forKey: key) ?? ""
        let fresh = unread.filter { $0.createdAt > last }
        if let newest = unread.map(\.createdAt).max() { defaults.set(newest, forKey: key) }
        return fresh
    }

    public func unreadCount() async throws -> Int {
        try await api.notifications(unreadOnly: true).items.count
    }
}
