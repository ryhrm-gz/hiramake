import CoreGraphics
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers

@testable import HiramakeCore

private struct Server: AttachmentServer {
  var error: URLError?

  func upload(_ data: Data, name: String, mimeType: String) async throws -> HiramakeCore.Attachment {
    if let error { throw error }
    return Attachment(id: "att-\(name)", name: name, mimeType: mimeType, size: data.count)
  }
}

@MainActor
private final class Sent {
  private(set) var actions: [ComposerAction] = []
  private(set) var composers: Set<String> = []
  lazy var uploads = FileUploads { [unowned self] in
    composers.insert($0)
    actions.append($1)
  }

  init(_ server: Server = Server()) { uploads.server = server }

  /// Waits for as many actions.
  func first(_ count: Int) async throws -> [ComposerAction] {
    for _ in 0..<500 where actions.count < count { try await Task.sleep(for: .milliseconds(10)) }
    try #require(actions.count == count)
    return actions
  }
}

private func png() throws -> Data {
  let context = CGContext(
    data: nil, width: 4, height: 2, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
  let image = try #require(context?.makeImage())
  let data = NSMutableData()
  let destination = try #require(
    CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil))
  CGImageDestinationAddImage(destination, image, nil)
  #expect(CGImageDestinationFinalize(destination))
  return data as Data
}

@MainActor
@Test func anAddedFileIsUploadedAtOnce() async throws {
  let sent = Sent()
  let data = try png()
  sent.uploads.add([DraftFile(name: "shot.png", content: .data(data))], to: "t1")
  let actions = try await sent.first(2)
  guard case .addFile(let key, "shot.png") = actions[0] else { return #expect(Bool(false)) }
  let attachment = Attachment(id: "att-shot.png", name: "shot.png", mimeType: "image/png", size: data.count)
  #expect(actions[1] == .uploadedFile(key: key, attachment))
  #expect(sent.composers == ["t1"])
  #expect(sent.uploads.image(key)?.width == 4)

  sent.uploads.remove(key, from: "t1")
  #expect(sent.actions.last == .removeFile(key: key))
  #expect(sent.uploads.image(key) == nil)
}

@MainActor
@Test func aFileThatCannotBeSavedSaysWhy() async throws {
  let folder = FileManager.default.temporaryDirectory
  let unreadable = Sent()
  unreadable.uploads.add([DraftFile(folder)], to: "t1")
  guard case .failedUpload(_, let reason) = try await unreadable.first(2)[1] else { return #expect(Bool(false)) }
  #expect(reason == "Could not read \(folder.lastPathComponent)")

  let refused = Sent(Server(error: URLError(.cannotConnectToHost)))
  refused.uploads.language = .ja
  refused.uploads.add([DraftFile(name: "a.txt", content: .data(Data([1])))], to: "t1")
  guard case .failedUpload(_, let refusal) = try await refused.first(2)[1] else { return #expect(Bool(false)) }
  #expect(refusal.hasPrefix("添付ファイルを保存できませんでした: "))
}

@MainActor
@Test func aFileThatIsTooLargeIsNotAdded() {
  let sent = Sent()
  let large = DraftFile(name: "large.bin", content: .data(Data(count: FileUploads.maxBytes + 1)))
  sent.uploads.add([large, DraftFile(name: "a.txt", content: .data(Data()))], to: "t1")
  guard case .addFile(_, "a.txt") = sent.actions[0] else { return #expect(Bool(false)) }
  #expect(sent.actions[1] == .rejectFiles(message: "Cannot attach files over 30 MB: large.bin"))
}

@MainActor
@Test func aRemovedFileTellsNothingMore() async throws {
  let sent = Sent()
  sent.uploads.add([DraftFile(name: "a.txt", content: .data(Data()))], to: "t1")
  guard case .addFile(let key, _) = sent.actions[0] else { return #expect(Bool(false)) }
  sent.uploads.remove(key, from: "t1")
  try await Task.sleep(for: .milliseconds(50))
  #expect(sent.actions.count == 2)
}

@Test func aNameGoesIntoAnAddressWhole() throws {
  let client = ServerClient(ServerConnection(url: "http://127.0.0.1:1", webURL: "", token: "t"))
  let url = try #require(client.request("/attachments", query: ["name": "a+b &=図.png"], timeout: 1).url)
  let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
  #expect(items == [URLQueryItem(name: "name", value: "a+b &=図.png")])
  #expect(url.query()?.contains("+") == false)
}
