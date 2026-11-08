import AppKit
import Foundation

@MainActor
public final class IconImporter {
    public let iconDirectory: URL
    private let fileManager: FileManager

    public init(storageDirectory: URL? = nil, fileManager: FileManager = .default) {
        self.fileManager = fileManager
        let root = storageDirectory ?? LibraryStore.defaultRoot(fileManager: fileManager)
        self.iconDirectory = root.appendingPathComponent("Icons", isDirectory: true)
        try? fileManager.createDirectory(at: iconDirectory, withIntermediateDirectories: true)
    }

    public func importIcon(from url: URL) throws -> String {
        guard let image = NSImage(contentsOf: url) else {
            throw IconImportError.unreadableImage
        }
        return try save(image)
    }

    public func importApplicationIcon(at appURL: URL) throws -> String {
        try importSystemIcon(at: appURL)
    }

    public func importFolderIcon(at folderURL: URL) throws -> String {
        try importSystemIcon(at: folderURL)
    }

    private func importSystemIcon(at url: URL) throws -> String {
        let image = NSWorkspace.shared.icon(forFile: url.path)
        guard image.isValid else { throw IconImportError.unreadableImage }
        return try save(image)
    }

    public func iconURL(for filename: String) -> URL? {
        let url = iconDirectory.appendingPathComponent(filename)
        return fileManager.fileExists(atPath: url.path) ? url : nil
    }

    private func save(_ source: NSImage) throws -> String {
        let size = NSSize(width: 512, height: 512)
        let canvas = NSImage(size: size)
        canvas.lockFocus()

        NSColor.clear.setFill()
        NSRect(origin: .zero, size: size).fill()
        guard source.size.width > 0, source.size.height > 0 else {
            canvas.unlockFocus()
            throw IconImportError.unreadableImage
        }
        let scale = min(size.width / source.size.width, size.height / source.size.height)
        let drawSize = NSSize(
            width: source.size.width * scale,
            height: source.size.height * scale
        )
        source.draw(
            in: NSRect(
                x: (size.width - drawSize.width) / 2,
                y: (size.height - drawSize.height) / 2,
                width: drawSize.width,
                height: drawSize.height
            ),
            from: .zero,
            operation: .sourceOver,
            fraction: 1
        )
        canvas.unlockFocus()

        guard
            let tiff = canvas.tiffRepresentation,
            let bitmap = NSBitmapImageRep(data: tiff),
            let png = bitmap.representation(using: .png, properties: [:])
        else {
            throw IconImportError.writeFailed
        }
        let filename = "\(UUID().uuidString).png"
        try png.write(to: iconDirectory.appendingPathComponent(filename), options: .atomic)
        return filename
    }
}

public enum IconImportError: Error, Equatable {
    case unreadableImage
    case writeFailed
}
