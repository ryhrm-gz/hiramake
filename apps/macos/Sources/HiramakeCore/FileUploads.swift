import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// A file that the user adds to a message.
public struct DraftFile: Sendable {
  public enum Content: Sendable {
    case file(URL)
    case data(Data)
  }

  public let name: String
  public let content: Content

  public init(name: String, content: Content) {
    self.name = name
    self.content = content
  }

  public init(_ url: URL) {
    self.init(name: url.lastPathComponent, content: .file(url))
  }

  /// By the name. Empty for one that is not known.
  var mimeType: String {
    UTType(filenameExtension: (name as NSString).pathExtension)?.preferredMIMEType ?? ""
  }

  var size: Int {
    switch content {
    case .file(let url): (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
    case .data(let data): data.count
    }
  }

  func read() throws -> Data {
    switch content {
    case .file(let url): try Data(contentsOf: url)
    case .data(let data): data
    }
  }
}

public protocol AttachmentServer: Sendable {
  func upload(_ data: Data, name: String, mimeType: String) async throws -> Attachment
}

/// Hands the files of the messages being written to the server. Each is on its way as soon as it is added, and the
/// message will carry only the id it gets.
@MainActor
public final class FileUploads {
  /// The largest file a message can carry: `MAX_ATTACHMENT_BYTES` in the protocol.
  public static let maxBytes = 30 * 1024 * 1024
  /// The images that agents see as such: `isImageAttachment` in the protocol.
  private nonisolated static let imageTypes = ["image/png", "image/jpeg", "image/gif", "image/webp"]

  public var server: (any AttachmentServer)?
  public var language: AppLanguage = .fallback
  /// Tells the page of the composer with this id, also while another is shown.
  private let send: (String, ComposerAction) -> Void
  private var running: [String: Task<Void, Never>] = [:]
  /// By the file's key. One that had to go shows as any other file.
  private let images = NSCache<NSString, CGImage>()

  public init(send: @escaping (String, ComposerAction) -> Void) {
    self.send = send
    images.countLimit = 40
  }

  /// What to show of an image, once it is uploaded.
  public func image(_ key: String) -> CGImage? { images.object(forKey: key as NSString) }

  public func add(_ files: [DraftFile], to composer: String) {
    for file in files where file.size <= Self.maxBytes { upload(file, to: composer) }
    let tooLarge = files.filter { $0.size > Self.maxBytes }.map(\.name)
    guard !tooLarge.isEmpty else { return }
    let limit = Self.maxBytes / 1024 / 1024
    let names = tooLarge.joined(separator: language.strings.usage.listSeparator)
    send(composer, .rejectFiles(message: language.strings.composer.fileTooLarge(limit: "\(limit)", names: names)))
  }

  public func remove(_ key: String, from composer: String) {
    running.removeValue(forKey: key)?.cancel()
    images.removeObject(forKey: key as NSString)
    send(composer, .removeFile(key: key))
  }

  private func upload(_ file: DraftFile, to composer: String) {
    let key = UUID().uuidString
    send(composer, .addFile(key: key, name: file.name))
    running[key] = Task { [weak self, server] in
      let result: ComposerAction
      do {
        let (data, image) = try await Self.read(file)
        guard let server else { throw URLError(.notConnectedToInternet) }
        let attachment = try await server.upload(data, name: file.name, mimeType: file.mimeType)
        if let image { self?.images.setObject(image, forKey: key as NSString) }
        result = .uploadedFile(key: key, attachment)
      } catch is Unreadable {
        // Also what adding a folder ends in.
        let s = (self?.language ?? .fallback).strings.composer
        result = .failedUpload(key: key, message: s.fileReadFailed(name: file.name))
      } catch {
        let s = (self?.language ?? .fallback).strings.composer
        result = .failedUpload(
          key: key, message: s.fileSaveFailed(error: error.localizedDescription))
      }
      guard !Task.isCancelled, let self else { return }
      running[key] = nil
      send(composer, result)
    }
  }

  private struct Unreadable: Error {}

  @concurrent
  private nonisolated static func read(_ file: DraftFile) async throws -> (Data, CGImage?) {
    guard let data = try? file.read() else { throw Unreadable() }
    guard imageTypes.contains(file.mimeType), let source = CGImageSourceCreateWithData(data as CFData, nil) else {
      return (data, nil)
    }
    // Enough for the enlarged one too.
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: 1600,
    ]
    return (data, CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary))
  }
}
