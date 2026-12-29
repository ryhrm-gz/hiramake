import Foundation

// The prompts the app sends agents (`packages/protocol/src/prompts.ts`). `ProtocolTests.swift` checks that both sides
// have the same.

public enum Prompt: String, Codable, CodingKeyRepresentable, CaseIterable, Identifiable, Sendable {
  case commit, commitAndPush, createPullRequest, resolveConflicts, fixChecks, addressReview, threadTitle, branchName

  /// As the settings list them.
  public static let gitActions: [Prompt] = [
    .commit, .commitAndPush, .createPullRequest, .resolveConflicts, .fixChecks, .addressReview,
  ]
  public static let generated: [Prompt] = [.threadTitle, .branchName]

  public var id: Self { self }

  /// The names of its parts, in the order they are sent. Of a section with several only the one that fits the situation
  /// is.
  public var sections: [[String]] {
    switch self {
    case .resolveConflicts:
      [
        ["rules"], ["prepareConflicted", "prepareMerge", "prepareLocalMerge"], ["resolve"],
        ["finishPush", "finishNoPush"], ["report"],
      ]
    default: [["text"]]
    }
  }

  public var parts: [String] { sections.flatMap(\.self) }

  public var variables: [PromptVariable] {
    switch self {
    case .commit: []
    case .commitAndPush: [.branch, .remote]
    case .createPullRequest, .resolveConflicts: [.branch, .base, .remote]
    case .fixChecks, .addressReview: [.pullRequest, .branch, .remote]
    case .threadTitle, .branchName: [.request]
    }
  }

  public func builtIn(_ part: String, in language: AppLanguage) -> String {
    BuiltInPrompts.texts(in: language)["\(rawValue).\(part)"] ?? ""
  }

  public func title(in language: AppLanguage) -> String {
    let s = language.strings.prompts
    return switch self {
    case .commit: s.commit
    case .commitAndPush: s.commitAndPush
    case .createPullRequest: s.createPullRequest
    case .resolveConflicts: s.resolveConflicts
    case .fixChecks: s.fixChecks
    case .addressReview: s.addressReview
    case .threadTitle: s.threadTitle
    case .branchName: s.branchName
    }
  }
}

/// Stands in a prompt as `{branch}`, and is filled in when it is sent.
public enum PromptVariable: String, CaseIterable, Sendable {
  case branch, base, remote
  case pullRequest = "pr_url"
  case request

  public var written: String { "{\(rawValue)}" }

  /// Where the variables among `variables` are in a text.
  public static func ranges(of variables: [PromptVariable], in text: String) -> [NSRange] {
    let text = text as NSString
    return variables.flatMap { variable in
      var found: [NSRange] = []
      var rest = NSRange(location: 0, length: text.length)
      while true {
        let next = text.range(of: variable.written, options: .literal, range: rest)
        if next.location == NSNotFound { return found }
        found.append(next)
        rest = NSRange(location: next.upperBound, length: text.length - next.upperBound)
      }
    }
  }
}

/// The built-in text in a language, or the user's own.
public enum PromptChoice: Hashable, Sendable {
  case builtIn(AppLanguage)
  case custom
}

extension PromptChoice: Codable {
  public init(from decoder: any Decoder) throws {
    let container = try decoder.singleValueContainer()
    let name = try container.decode(String.self)
    if name == "custom" {
      self = .custom
    } else if let language = AppLanguage(rawValue: name) {
      self = .builtIn(language)
    } else {
      throw DecodingError.dataCorruptedError(in: container, debugDescription: "No choice of a prompt: \(name)")
    }
  }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.singleValueContainer()
    switch self {
    case .builtIn(let language): try container.encode(language)
    case .custom: try container.encode("custom")
    }
  }
}

public struct PromptSetting: Codable, Equatable, Sendable {
  public struct Custom: Codable, Equatable, Sendable {
    /// The language of the built-in text it was made from.
    public var from: AppLanguage
    /// The text of every part.
    public var parts: [String: String]
  }

  /// Nil until the user picks one: the built-in text in the app's language.
  public private(set) var choice: PromptChoice?
  /// What the user has written. It is kept while a built-in text is picked, until the prompt is reset.
  public private(set) var custom: Custom?

  public init() {}

  init(choice: PromptChoice?, custom: Custom? = nil) {
    self.choice = choice
    self.custom = custom
  }

  /// The server wants the nulls written out.
  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encode(choice, forKey: .choice)
    try container.encode(custom, forKey: .custom)
  }

  public var isStandard: Bool { self == PromptSetting() }

  /// The user's text, if it is the one that is sent.
  public var used: Custom? { choice == .custom ? custom : nil }

  /// What is sent while the app is in `language`.
  public func effectiveChoice(in language: AppLanguage) -> PromptChoice {
    if used != nil { return .custom }
    if case .builtIn(let picked) = choice { return .builtIn(picked) }
    return .builtIn(language)
  }

  public func text(_ part: String, of prompt: Prompt, in language: AppLanguage) -> String {
    switch effectiveChoice(in: language) {
    case .custom: custom?.parts[part] ?? ""
    case .builtIn(let language): prompt.builtIn(part, in: language)
    }
  }

  /// Whether the user's text is another than the one it was made from.
  public func isChanged(_ part: String, of prompt: Prompt) -> Bool {
    guard let used else { return false }
    return used.parts[part] != prompt.builtIn(part, in: used.from)
  }

  /// The user's own text goes on from the one shown before, or from where it was left.
  public mutating func choose(_ next: PromptChoice, of prompt: Prompt, in language: AppLanguage) {
    if next == .custom && custom == nil { custom = copy(of: prompt, in: language) }
    choice = next
  }

  /// Makes the prompt the user's own.
  public mutating func edit(_ part: String, of prompt: Prompt, to text: String, in language: AppLanguage) {
    guard text != self.text(part, of: prompt, in: language) else { return }
    var next = used ?? copy(of: prompt, in: language)
    next.parts[part] = text
    custom = next
    choice = .custom
  }

  private func copy(of prompt: Prompt, in language: AppLanguage) -> Custom {
    let from = if case .builtIn(let picked) = effectiveChoice(in: language) { picked } else { language }
    return Custom(from: from, parts: prompt.parts.reduce(into: [:]) { $0[$1] = prompt.builtIn($1, in: from) })
  }
}
