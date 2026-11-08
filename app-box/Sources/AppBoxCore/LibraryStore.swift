import Combine
import Foundation

@MainActor
public final class LibraryStore: ObservableObject {
    @Published public private(set) var items: [AppItem] = []

    public let rootDirectory: URL
    public var libraryURL: URL { rootDirectory.appendingPathComponent("library.json") }
    private let fileManager: FileManager

    public init(storageDirectory: URL? = nil, fileManager: FileManager = .default) {
        self.fileManager = fileManager
        self.rootDirectory = storageDirectory ?? Self.defaultRoot(fileManager: fileManager)
        try? fileManager.createDirectory(at: rootDirectory, withIntermediateDirectories: true)
        load()
    }

    public static func defaultRoot(fileManager: FileManager = .default) -> URL {
        fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("AppBox", isDirectory: true)
    }

    @discardableResult
    public func addApplication(
        name: String,
        path: String,
        iconFilename: String?
    ) throws -> AppItem {
        let item = AppItem(
            name: name,
            kind: .application,
            applicationPath: path,
            iconFilename: iconFilename
        )
        try commit(adding: item)
        return item
    }

    @discardableResult
    public func addFolder(
        name: String,
        path: String,
        iconFilename: String?
    ) throws -> AppItem {
        let item = AppItem(
            name: name,
            kind: .folder,
            applicationPath: path,
            iconFilename: iconFilename
        )
        try commit(adding: item)
        return item
    }

    @discardableResult
    public func addCommand(
        name: String,
        command: String,
        stopCommand: String? = nil,
        customActions: [CustomCommandAction] = [],
        statusCommand: String? = nil,
        iconFilename: String?
    ) throws -> AppItem {
        let item = AppItem(
            name: name,
            kind: .command,
            command: command,
            stopCommand: stopCommand,
            customActions: customActions,
            statusCommand: statusCommand,
            iconFilename: iconFilename
        )
        try commit(adding: item)
        return item
    }

    public func updateCommand(
        id: UUID,
        name: String,
        command: String,
        stopCommand: String? = nil,
        customActions: [CustomCommandAction] = [],
        statusCommand: String? = nil,
        iconFilename: String?
    ) throws {
        try mutate { items in
            guard let index = items.firstIndex(where: { $0.id == id && $0.kind == .command }) else {
                throw StoreError.itemNotFound
            }
            items[index].name = name
            items[index].command = command
            items[index].stopCommand = stopCommand
            items[index].customActions = customActions
            items[index].statusCommand = statusCommand
            items[index].iconFilename = iconFilename
        }
    }

    public func relocateApplication(id: UUID, path: String, iconFilename: String?) throws {
        try mutate { items in
            guard let index = items.firstIndex(where: { $0.id == id && $0.kind == .application }) else {
                throw StoreError.itemNotFound
            }
            items[index].applicationPath = path
            items[index].iconFilename = iconFilename
        }
    }

    public func remove(id: UUID) throws {
        try mutate { $0.removeAll { $0.id == id } }
    }

    public func moveItem(id: UUID, before targetID: UUID) throws {
        guard id != targetID else { return }
        try mutate { items in
            guard let sourceIndex = items.firstIndex(where: { $0.id == id }),
                  let targetIndex = items.firstIndex(where: { $0.id == targetID }) else {
                throw StoreError.itemNotFound
            }
            let item = items.remove(at: sourceIndex)
            guard let adjustedTargetIndex = items.firstIndex(where: { $0.id == targetID }) else {
                items.insert(item, at: min(targetIndex, items.count))
                throw StoreError.itemNotFound
            }
            items.insert(item, at: adjustedTargetIndex)
        }
    }

    private func commit(adding item: AppItem) throws {
        try mutate { $0.append(item) }
    }

    private func mutate(_ change: (inout [AppItem]) throws -> Void) throws {
        let original = items
        var changed = items
        try change(&changed)
        items = changed
        do {
            try save()
        } catch {
            items = original
            throw error
        }
    }

    private func save() throws {
        try fileManager.createDirectory(at: rootDirectory, withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        let data = try encoder.encode(LibraryDocument(items: items))
        try data.write(to: libraryURL, options: .atomic)
    }

    private func load() {
        guard fileManager.fileExists(atPath: libraryURL.path) else { return }
        do {
            let data = try Data(contentsOf: libraryURL)
            let document = try JSONDecoder().decode(LibraryDocument.self, from: data)
            guard document.version == 1 else {
                throw StoreError.unsupportedVersion
            }
            items = document.items
        } catch {
            backUpCorruptLibrary()
            items = []
        }
    }

    private func backUpCorruptLibrary() {
        let formatter = ISO8601DateFormatter()
        let stamp = formatter.string(from: Date())
            .replacingOccurrences(of: ":", with: "-")
        let backup = rootDirectory.appendingPathComponent("library.corrupt-\(stamp).json")
        try? fileManager.moveItem(at: libraryURL, to: backup)
    }
}

public enum StoreError: Error, Equatable {
    case itemNotFound
    case unsupportedVersion
}
