import Foundation

// Where a message is written, as the page tells it (`packages/protocol/src/window.ts`): a part of the window as those in
// `WindowParts.swift`, and checked with them.

/// A file that the server keeps for a message.
public struct Attachment: Decodable, Equatable, Sendable {
  public let id: String
  public let name: String
  /// Empty when it is not known.
  public let mimeType: String
  public let size: Int
}

/// A thread by its title, for a message that names it.
public struct ThreadName: Decodable, Hashable, Sendable {
  public let threadId: String
  public let title: String
  public let provider: ProviderKind
}

/// A terminal or a run command by its title, for a message that names it.
public struct TerminalName: Decodable, Hashable, Sendable {
  public enum Run: String, Decodable, Sendable { case running, exited }

  /// What the message calls it.
  public let name: String
  public let title: String
  /// Whether the run command is still at work. Nil for a terminal with a shell.
  public let run: Run?
}

public struct ComposerState: Decodable, Equatable, Sendable {
  public enum Variant: String, Decodable, Sendable {
    /// Follows up in a thread.
    case reply
    /// Starts a thread, with a provider to pick.
    case start
  }

  /// What a thread is in its project.
  public enum Role: String, Decodable, CaseIterable, Sendable { case lead, member }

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
    /// The passages that were commented on, as they stand in `text`.
    public let quotes: [String]
    /// How often the page has asked for the message to be sent.
    public let submits: Int
    public let attachments: [File]
  }

  public let variant: Variant
  /// Nil for a thread that is in no project, and for a new one.
  public let role: Role?
  /// The folder whose files and skills are offered.
  public let cwd: String
  public let provider: ProviderKind
  public let draft: Draft
  /// The `value` of one of the provider's models.
  public let model: String
  /// The providers to pick a model of: a thread has only its own.
  public let agents: [ModelMenu.Agent]
  /// The models that a message can name, of every provider.
  public let mentionable: [ModelMenu.Agent]
  /// The threads that the draft names.
  public let threads: [ThreadName]
  /// The terminals of the folder that a message can name, and its run commands that were started.
  public let terminals: [TerminalName]
  /// Nil for a model without levels.
  public let effort: ModelMenu.Effort?
  /// The model and the effort can't be changed now.
  public let modelFixed: Bool
  /// Nil for a new thread, and until the agent has told.
  public let context: ContextUsage?
  /// Where the thread is to stop before the user's plan is used up.
  public let usageLines: [UsageStopLine]
  public let connected: Bool
  /// The message is on its way, and can't be changed.
  public let sending: Bool
  /// When the running turn started, in ISO 8601. It can be interrupted. Nil while none runs.
  public let turnStartedAt: String?
  public let interrupting: Bool

  public var running: Bool { turnStartedAt != nil }

  /// How long the turn has run at `now`, as `2:19`.
  public func elapsed(at now: Date) -> String? {
    guard let turnStartedAt,
      let start = try? Date(turnStartedAt, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    else { return nil }
    let seconds = max(Int(now.timeIntervalSince(start)), 0)
    let (hours, minutes) = (seconds / 3600, seconds / 60 % 60)
    let rest = String(format: "%02d", seconds % 60)
    return hours > 0 ? "\(hours):\(String(format: "%02d", minutes)):\(rest)" : "\(minutes):\(rest)"
  }

  public var takesFiles: Bool { connected && !sending }

  /// Whether the agent can be asked to compact the conversation now.
  public var canCompact: Bool { connected && !sending && !running }

  public var modelMenu: ModelMenu {
    ModelMenu(provider: provider, model: model, agents: agents, effort: effort, isFixed: modelFixed)
  }

  /// Whether there is nothing to send, neither files nor `text`, which the page may not have yet.
  public func isEmpty(_ text: String) -> Bool { draft.attachments.isEmpty && text.allSatisfy(\.isWhitespace) }

  /// Whether `text` can be sent with the files. A turn that is being stopped takes nothing in.
  public func canSend(_ text: String) -> Bool {
    connected && !sending && !interrupting && !isEmpty(text) && draft.attachments.allSatisfy { $0.attachment != nil }
  }

  /// What the empty text box says.
  public func placeholder(in language: AppLanguage) -> String {
    let s = language.strings.composer
    if running { return s.placeholderRunning }
    return switch role {
    case .lead: s.placeholderLead
    case .member: s.placeholderMember
    case nil: variant == .start ? s.placeholderStart : s.placeholderReply(provider: provider.label)
    }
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
  /// The thread's pane that the room is in: an enlarged image of the message covers it, and files are dropped on it.
  public let pane: PagePlace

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
  case pickModel(ProviderKind, String)
  case pickEffort(String)
  /// `FollowUp` is for while a turn runs.
  case submit(FollowUp)
  case interrupt
  /// Has the agent compact the conversation.
  case compact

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
    case .pickModel(let provider, let value):
      ["_tag": "PickedModel", "provider": provider.rawValue, "value": value]
    case .pickEffort(let value): ["_tag": "PickedEffort", "value": value]
    case .submit(let followUp): ["_tag": "Submitted", "followUp": followUp.rawValue]
    case .interrupt: ["_tag": "Interrupted"]
    case .compact: ["_tag": "ClickedCompact"]
    }
  }
}
