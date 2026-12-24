import AppKit
import HiramakeCore

/// The files in what is pasted or dropped: those of the Finder, those that an app only promises, and a picture alone.
@MainActor
enum PasteboardFiles {
  static let types: [NSPasteboard.PasteboardType] =
    [.fileURL, .png, .tiff] + NSFilePromiseReceiver.readableDraggedTypes.map { .init($0) }

  static func has(_ pasteboard: NSPasteboard) -> Bool {
    pasteboard.availableType(from: types) != nil
  }

  /// None when its text is what the user wants: an app that copies a table or a paragraph also offers a picture of it. A
  /// copied file comes with its name as text.
  static func pasted(from pasteboard: NSPasteboard) -> [DraftFile] {
    let files = copied(from: pasteboard)
    let lines = (pasteboard.string(forType: .string) ?? "").split(whereSeparator: \.isNewline)
    return lines.allSatisfy { line in files.contains { $0.name == line } } ? files : []
  }

  /// Calls `deliver` once for each promised file, when it is there.
  static func dropped(from pasteboard: NSPasteboard, deliver: @escaping @MainActor ([DraftFile]) -> Void) {
    let urls = fileURLs(in: pasteboard)
    let promises = pasteboard.readObjects(forClasses: [NSFilePromiseReceiver.self]) as? [NSFilePromiseReceiver] ?? []
    if !urls.isEmpty || promises.isEmpty { return deliver(copied(from: pasteboard)) }
    let folder = FileManager.default.temporaryDirectory.appending(path: "hiramake-\(UUID().uuidString)")
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    for promise in promises {
      promise.receivePromisedFiles(atDestination: folder, operationQueue: .main) { url, error in
        guard error == nil else { return }
        MainActor.assumeIsolated { deliver([DraftFile(url)]) }
      }
    }
  }

  private static func copied(from pasteboard: NSPasteboard) -> [DraftFile] {
    let urls = fileURLs(in: pasteboard)
    if !urls.isEmpty { return urls.map { DraftFile($0) } }
    guard let picture = picture(in: pasteboard) else { return [] }
    return [DraftFile(name: "image.png", content: .data(picture))]
  }

  private static func fileURLs(in pasteboard: NSPasteboard) -> [URL] {
    pasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
  }

  private static func picture(in pasteboard: NSPasteboard) -> Data? {
    if let png = pasteboard.data(forType: .png) { return png }
    let tiff = pasteboard.data(forType: .tiff).flatMap { NSBitmapImageRep(data: $0) }
    return tiff?.representation(using: .png, properties: [:])
  }
}

extension ComposerModel {
  /// What is over the card, nil for nothing.
  func dragged(_ pasteboard: NSPasteboard?) -> NSDragOperation {
    isDropTarget = takesFiles && pasteboard.map(PasteboardFiles.has) == true
    return isDropTarget ? .copy : []
  }

  func drop(_ pasteboard: NSPasteboard) -> Bool {
    isDropTarget = false
    PasteboardFiles.dropped(from: pasteboard) { [weak self] in self?.add($0) }
    return true
  }
}
