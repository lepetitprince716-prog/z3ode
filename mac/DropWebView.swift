import Cocoa
import ImageIO
import UniformTypeIdentifiers
import WebKit

enum Attachments {
    static let folder = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Application Support/Herdr Desktop/attachments")
    private static let sendable: [UTType] = [.png, .jpeg, .gif, .webP]
    private static let maxBytes = 3_500_000
    private static let maxSide = 2400

    static func accepts(_ pasteboard: NSPasteboard) -> Bool {
        pasteboard.canReadObject(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true])
            || pasteboard.canReadObject(forClasses: [NSFilePromiseReceiver.self])
            || (pasteboard.canReadObject(forClasses: [NSImage.self]) && pasteboard.string(forType: .string) == nil)
    }

    static func read(_ pasteboard: NSPasteboard) -> [[String: Any]] {
        let urls = pasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
        let files = urls.compactMap(keep)
        if !files.isEmpty { return files.map(describe) }
        guard !pasteboard.canReadObject(forClasses: [NSFilePromiseReceiver.self]),
              let image = NSImage(pasteboard: pasteboard), let tiff = image.tiffRepresentation,
              let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:])
        else { return [] }
        let url = place(named: "图片.png")
        guard (try? png.write(to: url)) != nil else { return [] }
        return [describe(url)]
    }

    /// The screenshot thumbnail and most browsers hand over a file only once it is dropped.
    static func receivePromises(_ pasteboard: NSPasteboard, _ deliver: @escaping ([String: Any]) -> Void) {
        let receivers = pasteboard.readObjects(forClasses: [NSFilePromiseReceiver.self]) as? [NSFilePromiseReceiver] ?? []
        for receiver in receivers {
            receiver.receivePromisedFiles(atDestination: place(named: "").deletingLastPathComponent(), options: [:], operationQueue: .main) { url, error in
                if error == nil { deliver(describe(url)) }
            }
        }
    }

    private static func place(named name: String) -> URL {
        let own = folder.appendingPathComponent(UUID().uuidString)
        try? FileManager.default.createDirectory(at: own, withIntermediateDirectories: true)
        return own.appendingPathComponent(name.isEmpty ? "_" : name)
    }

    /// Files in a temporary folder disappear soon after the drop, so they are copied.
    private static func keep(_ url: URL) -> URL? {
        guard url.path.contains("/var/folders/") else { return url }
        let copy = place(named: url.lastPathComponent)
        return (try? FileManager.default.copyItem(at: url, to: copy)) == nil ? nil : copy
    }

    static func describe(_ url: URL) -> [String: Any] {
        var file: [String: Any] = ["name": url.lastPathComponent, "path": url.path]
        if let (type, data) = image(url) { file["image"] = ["mediaType": type, "data": data.base64EncodedString()] }
        return file
    }

    private static func image(_ url: URL) -> (String, Data)? {
        guard UTType(filenameExtension: url.pathExtension)?.conforms(to: .image) == true,
              let source = CGImageSourceCreateWithURL(url as CFURL, nil), CGImageSourceGetCount(source) > 0,
              let type = CGImageSourceGetType(source).flatMap({ UTType($0 as String) }),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int, let height = properties[kCGImagePropertyPixelHeight] as? Int
        else { return nil }
        if sendable.contains(type), max(width, height) <= maxSide, let data = try? Data(contentsOf: url), data.count <= maxBytes {
            return (type.preferredMIMEType!, data)
        }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: min(maxSide, max(width, height)),
        ]
        guard let small = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        let bitmap = NSBitmapImageRep(cgImage: small)
        if let png = bitmap.representation(using: .png, properties: [:]), png.count <= maxBytes { return ("image/png", png) }
        return bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.85]).map { ("image/jpeg", $0) }
    }
}

/// Takes files dropped from other apps itself, because a page never learns their paths. Drags that start in the page stay with WebKit.
final class DropWebView: WKWebView {
    private var hovered: NSPoint?

    override init(frame: CGRect, configuration: WKWebViewConfiguration) {
        super.init(frame: frame, configuration: configuration)
        registerForDraggedTypes(registeredDraggedTypes + [.fileURL, .png, .tiff] + NSFilePromiseReceiver.readableDraggedTypes.map { NSPasteboard.PasteboardType($0) })
    }

    required init?(coder: NSCoder) { nil }

    private func isOurs(_ drag: NSDraggingInfo) -> Bool {
        drag.draggingSource == nil && Attachments.accepts(drag.draggingPasteboard)
    }

    private func hover(_ point: NSPoint?) {
        guard point != hovered else { return }
        hovered = point
        callAsyncJavaScript(
            "window.herdrHover?.(x, y)", arguments: ["x": point.map { $0.x as Any } ?? NSNull(), "y": point.map { $0.y as Any } ?? NSNull()],
            in: nil, in: .page
        )
    }

    override func draggingEntered(_ drag: NSDraggingInfo) -> NSDragOperation {
        guard isOurs(drag) else { return super.draggingEntered(drag) }
        hover(convert(drag.draggingLocation, from: nil))
        return .copy
    }

    override func draggingUpdated(_ drag: NSDraggingInfo) -> NSDragOperation {
        guard isOurs(drag) else { return super.draggingUpdated(drag) }
        hover(convert(drag.draggingLocation, from: nil))
        return .copy
    }

    override func draggingExited(_ drag: NSDraggingInfo?) {
        if hovered != nil { hover(nil) } else { super.draggingExited(drag) }
    }

    override func prepareForDragOperation(_ drag: NSDraggingInfo) -> Bool {
        isOurs(drag) || super.prepareForDragOperation(drag)
    }

    override func performDragOperation(_ drag: NSDraggingInfo) -> Bool {
        guard isOurs(drag) else { return super.performDragOperation(drag) }
        let point = convert(drag.draggingLocation, from: nil)
        hover(nil)
        let files = Attachments.read(drag.draggingPasteboard)
        if files.isEmpty {
            Attachments.receivePromises(drag.draggingPasteboard) { [weak self] in self?.attach([$0], at: point) }
        } else {
            attach(files, at: point)
        }
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate()
        return true
    }

    override func concludeDragOperation(_ drag: NSDraggingInfo?) {
        if let drag, isOurs(drag) { return }
        super.concludeDragOperation(drag)
    }

    private func attach(_ files: [[String: Any]], at point: NSPoint) {
        callAsyncJavaScript("window.herdrAttach?.(files, x, y)", arguments: ["files": files, "x": point.x, "y": point.y], in: nil, in: .page)
    }
}
