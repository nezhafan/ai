import Foundation

public enum AppItemKind: String, Codable, Equatable, Sendable {
    case application
    case command
    case folder
}

public struct CustomCommandAction: Codable, Identifiable, Equatable, Sendable {
    public let id: UUID
    public var name: String
    public var command: String

    public init(id: UUID = UUID(), name: String, command: String) {
        self.id = id
        self.name = name
        self.command = command
    }
}

public struct AppItem: Codable, Identifiable, Equatable, Sendable {
    public let id: UUID
    public var name: String
    public var kind: AppItemKind
    public var applicationPath: String?
    public var command: String?
    public var stopCommand: String?
    public var customActions: [CustomCommandAction]
    public var statusCommand: String?
    public var iconFilename: String?

    public init(
        id: UUID = UUID(),
        name: String,
        kind: AppItemKind,
        applicationPath: String? = nil,
        command: String? = nil,
        stopCommand: String? = nil,
        customActions: [CustomCommandAction] = [],
        statusCommand: String? = nil,
        iconFilename: String? = nil
    ) {
        self.id = id
        self.name = name
        self.kind = kind
        self.applicationPath = applicationPath
        self.command = command
        self.stopCommand = stopCommand
        self.customActions = customActions
        self.statusCommand = statusCommand
        self.iconFilename = iconFilename
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case name
        case kind
        case applicationPath
        case command
        case stopCommand
        case customActions
        case statusCommand
        case iconFilename
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(UUID.self, forKey: .id)
        name = try container.decode(String.self, forKey: .name)
        kind = try container.decode(AppItemKind.self, forKey: .kind)
        applicationPath = try container.decodeIfPresent(String.self, forKey: .applicationPath)
        command = try container.decodeIfPresent(String.self, forKey: .command)
        stopCommand = try container.decodeIfPresent(String.self, forKey: .stopCommand)
        customActions = try container.decodeIfPresent(
            [CustomCommandAction].self,
            forKey: .customActions
        ) ?? []
        statusCommand = try container.decodeIfPresent(String.self, forKey: .statusCommand)
        iconFilename = try container.decodeIfPresent(String.self, forKey: .iconFilename)
    }
}

public struct LibraryDocument: Codable, Equatable, Sendable {
    public var version: Int
    public var items: [AppItem]

    public init(version: Int = 1, items: [AppItem] = []) {
        self.version = version
        self.items = items
    }
}
