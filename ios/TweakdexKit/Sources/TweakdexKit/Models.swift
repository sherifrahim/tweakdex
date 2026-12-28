import Foundation

public enum RightsStatus: String, Codable, Sendable {
    case openSource = "open_source"
    case authorizedModified = "authorized_modified"
    case unverified

    public var label: String {
        switch self {
        case .openSource: "Open source"
        case .authorizedModified: "Authorised modification"
        case .unverified: "Rights unverified"
        }
    }
}

public struct AppSummary: Codable, Identifiable, Hashable, Sendable {
    public let id: String
    public let slug: String
    public let name: String
    public let subtitle: String?
    public let developerName: String?
    public let iconUrl: String?
    public let rightsStatus: RightsStatus
    public let isFeatured: Bool?
    public let updatedAt: String
}

public struct Category: Codable, Hashable, Sendable {
    public let slug: String
    public let name: String
}

public struct ScanSummary: Codable, Hashable, Sendable {
    public let engine: String
    public let verdict: String
    public let scannedAt: String?
}

public struct ArtifactSummary: Codable, Identifiable, Hashable, Sendable {
    public let id: String
    public let sha256: String
    public let sizeBytes: Int64
    public let bundleId: String?
    public let version: String?
    public let isEncrypted: Bool?
    public let scans: [ScanSummary]
    /// The server's answer to "would the distribution gate offer this file". Never computed in the app.
    public let downloadable: Bool
}

public struct AppVersion: Codable, Identifiable, Hashable, Sendable {
    public let id: String
    public let version: String
    public let build: String
    public let minOsVersion: String?
    public let releaseNotes: String?
    public let releasedAt: String?
    public let createdAt: String
    public let artifacts: [ArtifactSummary]
}

public struct AppDetail: Codable, Identifiable, Hashable, Sendable {
    public let id: String
    public let slug: String
    public let name: String
    public let subtitle: String?
    public let description: String?
    public let developerName: String?
    public let bundleId: String
    public let homepageUrl: String?
    public let sourceCodeUrl: String?
    public let licenseSpdx: String?
    public let iconUrl: String?
    public let rightsStatus: RightsStatus
    public let rightsVerifiedAt: String?
    public let updatedAt: String
    public let categories: [Category]
    public let versions: [AppVersion]
    public let versionsNextCursor: String?
    public let repositoryCount: Int
}

public struct NotificationItem: Codable, Identifiable, Hashable, Sendable {
    public struct AppRef: Codable, Hashable, Sendable {
        public let id: String
        public let slug: String
        public let name: String
        public let iconUrl: String?
    }
    public struct VersionRef: Codable, Hashable, Sendable {
        public let id: String
        public let version: String
        public let build: String
        public let releasedAt: String?
    }
    public let id: String
    public let kind: String
    public let readAt: String?
    public let createdAt: String
    public let app: AppRef?
    public let version: VersionRef?
}

public struct Profile: Codable, Hashable, Sendable {
    public let id: String
    public let username: String?
    public let displayName: String?
    public let role: String
}

/// One page of a list, with the opaque cursor for the next page.
public struct Page<Item: Sendable>: Sendable {
    public let items: [Item]
    public let next: String?
}

struct Envelope<T: Decodable>: Decodable {
    let data: T
    let meta: [String: String?]?
}

struct ErrorEnvelope: Decodable {
    struct Body: Decodable {
        let code: String
        let message: String
    }
    let error: Body
}

public enum TweakdexError: Error, Equatable, Sendable {
    /// The API answered with its error envelope. `code` is one of the documented codes.
    case api(status: Int, code: String, message: String)
    case notSignedIn
    case invalidCallback(String)
    case unexpectedResponse(Int)

    public var userMessage: String {
        switch self {
        case let .api(_, _, message): message
        case .notSignedIn: "Sign in to continue."
        case let .invalidCallback(reason): "Sign-in did not finish: \(reason)"
        case let .unexpectedResponse(status): "The server answered with status \(status)."
        }
    }
}

enum JSON {
    static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }()
    static let encoder: JSONEncoder = {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        return encoder
    }()
}
