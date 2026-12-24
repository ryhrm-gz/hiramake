import Foundation

// Where a message is written, as the page tells it (`packages/protocol/src/window.ts`): a part of the window as those in
// `WindowParts.swift`, and checked with them.

/// A file that the server keeps for a message.
public struct Attachment: Codable, Equatable, Sendable {
  public let id: String
  public let name: String
  /// Empty when it is not known.
  public let mimeType: String
  public let size: Int
}

public struct ComposerState: Decodable, Equatable, Sendable {
  public enum Variant: String, Decodable, Sendable {
    /// Follows up in a thread.
    case reply
    /// Starts a thread, with a provider to pick.
    case start
  }

  public struct Draft: Decodable, Equatable, Sendable {
    public struct File: Decodable, Equatable, Identifiable, Sendable {
      public let key: String
      public let name: String
      /// Nil while the file is on its way to the server.
      public let attachment: Attachment?

      public var id: String { key }
    }

    public let text: String
    /// The last edit made here that `text` has.
    public let edit: Int
    public let attachments: [File]
  }

  public struct Menu: Decodable, Equatable, Sendable {
    public struct Option: Decodable, Equatable, Identifiable, Sendable {
      public let value: String
      public let label: String

      public var id: String { value }
    }

    public let value: String
    public let options: [Option]
    public let disabled: Bool

    public var label: String { options.first { $0.value == value }?.label ?? value }
  }

  public let variant: Variant
  /// The folder whose files and skills are offered.
  public let cwd: String
  public let provider: ProviderKind
  public let draft: Draft
  public let model: Menu
  /// Nil for a model without levels.
  public let effort: Menu?
  public let connected: Bool
  /// The message is on its way, and can't be changed.
  public let sending: Bool
  /// A turn runs, which can be interrupted.
  public let running: Bool
  public let interrupting: Bool

  public var takesFiles: Bool { connected && !sending }

  /// Whether `text`, which the page may not have yet, can be sent with the files.
  public func canSend(_ text: String) -> Bool {
    let isEmpty = draft.attachments.isEmpty && text.allSatisfy(\.isWhitespace)
    return connected && !sending && !running && !isEmpty && draft.attachments.allSatisfy { $0.attachment != nil }
  }

  /// What the empty text box says.
  public func placeholder(sendKey: SendKey) -> String {
    if running { return "現在のターンが完了するまでお待ちください…" }
    let task =
      variant == .start ? "作業内容を入力…" : "\(provider.label) に調査・編集・コマンド実行を依頼…"
    return "\(task) (\(sendKey.label) で送信、\(sendKey.lineBreakLabel) で改行)"
  }
}

/// The room the page keeps for the composer, in points from its own top left.
public struct ComposerPlace: Decodable, Equatable, Sendable {
  public let x: Double
  public let y: Double
  public let width: Double
  public let height: Double
  /// The page shows something over all of it, such as an enlarged image.
  public let covered: Bool

  /// Where a composer that is `height` high goes. While the page still has to make room for it, it already is where it
  /// will be: a reply keeps its bottom, and the other its middle.
  public func frame(height: Double, variant: ComposerState.Variant) -> CGRect {
    let missing = height - self.height
    return CGRect(x: x, y: y - (variant == .reply ? missing : missing / 2), width: width, height: height)
  }
}

public enum ComposerAction: Equatable, Sendable {
  /// `edit` counts the edits in the text box, for the page to tell which it has.
  case edit(text: String, edit: Int)
  case addFile(key: String, name: String)
  case uploadedFile(key: String, Attachment)
  case failedUpload(key: String, message: String)
  /// Files that can't be sent, and were not added.
  case rejectFiles(message: String)
  case removeFile(key: String)
  case pickProvider(ProviderKind)
  case pickModel(String)
  case pickEffort(String)
  case submit
  case interrupt

  /// As the page takes it.
  var message: [String: Any] {
    switch self {
    case .edit(let text, let edit): ["_tag": "Edited", "text": text, "edit": edit]
    case .addFile(let key, let name): ["_tag": "AddedFile", "key": key, "name": name]
    case .uploadedFile(let key, let file):
      [
        "_tag": "UploadedFile", "key": key,
        "attachment": ["id": file.id, "name": file.name, "mimeType": file.mimeType, "size": file.size] as [String: Any],
      ]
    case .failedUpload(let key, let message): ["_tag": "FailedUpload", "key": key, "message": message]
    case .rejectFiles(let message): ["_tag": "RejectedFiles", "message": message]
    case .removeFile(let key): ["_tag": "RemovedFile", "key": key]
    case .pickProvider(let provider): ["_tag": "PickedProvider", "provider": provider.rawValue]
    case .pickModel(let value): ["_tag": "PickedModel", "value": value]
    case .pickEffort(let value): ["_tag": "PickedEffort", "value": value]
    case .submit: ["_tag": "Submitted"]
    case .interrupt: ["_tag": "Interrupted"]
    }
  }
}
