import Foundation

/// A file, folder or skill that a message names. `text` is what the agent reads, such as `@src/a.ts` or `/review`.
public struct PromptMention: Hashable, Sendable {
  public enum Kind: Sendable { case file, directory, skill }

  public let kind: Kind
  public let text: String

  public init(_ kind: Kind, _ text: String) {
    self.kind = kind
    self.text = text
  }

  /// A file or folder of the worktree, as the server reads it (`formatFileMention` in the protocol).
  public init(_ entry: FileEntry) {
    let path = entry.kind == .directory ? "\(entry.path)/" : entry.path
    let isQuoted = path.contains(where: \.isWhitespace)
    self.init(entry.kind == .directory ? .directory : .file, isQuoted ? "@\"\(path)\"" : "@\(path)")
  }

  public init(_ skill: ProviderSkill) {
    self.init(.skill, "/\(skill.name)")
  }

  /// The whole path or skill behind the name.
  public var title: String {
    kind == .skill ? text : text.dropFirst().trimmingCharacters(in: ["\""])
  }

  /// The short name that stands in the text box.
  public var name: String {
    if kind == .skill { return String(text.dropFirst()) }
    return title.split(separator: "/").last.map(String.init) ?? title
  }
}

/// A message as the text box shows it: text, and the mentions it draws as chips.
public enum PromptPart: Hashable, Sendable {
  case text(String)
  case mention(PromptMention)

  var text: String {
    switch self {
    case .text(let text): text
    case .mention(let mention): mention.text
    }
  }

  var isMention: Bool { if case .mention = self { true } else { false } }
}

public enum PromptText {
  // The forms the server reads, as whole words (`parseFileMentions` in the protocol).
  private static let fileMention = regex(#"(?<=^|\s)@(?:"[^"\n]+"|[^\s"]+)(?=\s|\z)"#)
  // Agents run a skill only at the start of the message. A second slash makes it a path.
  private static let skillMention = regex(#"^\s*(/[^\s/／]+)(?=\s|\z)"#)
  // `@effect/ui` or `@layer` is more likely a package or code than a file, so a path needs an extension or a last slash.
  private static let pathLike = regex(#"(?:\.[A-Za-z0-9_]+|/)\z"#)

  static func regex(_ pattern: String) -> NSRegularExpression {
    // The patterns are the ones in the sources.
    try! NSRegularExpression(pattern: pattern)
  }

  /// Splits a message into text and mentions. A file that doesn't look like a path is one only when in `picked`.
  public static func parse(_ value: String, picked: Set<String> = []) -> [PromptPart] {
    let string = value as NSString
    let all = NSRange(location: 0, length: string.length)
    var mentions: [(range: NSRange, mention: PromptMention)] = []
    if let skill = skillMention.firstMatch(in: value, range: all)?.range(at: 1) {
      mentions.append((skill, PromptMention(.skill, string.substring(with: skill))))
    }
    for match in fileMention.matches(in: value, range: all) {
      let text = string.substring(with: match.range)
      let path = PromptMention(.file, text).title
      let isPath = pathLike.firstMatch(in: path, range: NSRange(location: 0, length: path.utf16.count)) != nil
      guard picked.contains(text) || isPath else { continue }
      mentions.append((match.range, PromptMention(path.hasSuffix("/") ? .directory : .file, text)))
    }
    var parts: [PromptPart] = []
    var end = 0
    for (range, mention) in mentions {
      parts.append(.text(string.substring(with: NSRange(location: end, length: range.location - end))))
      parts.append(.mention(mention))
      end = NSMaxRange(range)
    }
    parts.append(.text(string.substring(from: end)))
    return parts.filter { !$0.text.isEmpty }
  }

  /// The message the agent gets. A space goes between a mention and what touches it, which would hide it otherwise.
  public static func format(_ parts: [PromptPart]) -> String {
    var value = ""
    var isAfterMention = false
    for part in parts where !part.text.isEmpty {
      let touches = part.isMention || isAfterMention
      if touches, let last = value.last, !last.isWhitespace, part.text.first?.isWhitespace == false { value += " " }
      value += part.text
      isAfterMention = part.isMention
    }
    return value
  }
}

/// What is typed before the caret that a menu can complete: a file after `@`, or a skill after `/`.
public struct PromptTrigger: Equatable, Sendable {
  public enum Kind: Sendable { case file, skill }

  public let kind: Kind
  /// From its `@` or `/` to the caret, in the text box's own text.
  public let range: NSRange
  public let query: String

  /// As typed, in the narrow form that a mention has.
  public var typed: String { (kind == .file ? "@" : "/") + query }

  // A Japanese input method types the wide forms. A letter before the `@` makes it an address.
  private static let file = PromptText.regex(#"(?<![A-Za-z0-9_.+-])[@＠]([^\s@＠"]*)\z"#)
  // Agents run a skill only at the start of the message. A second slash makes it a path.
  private static let skill = PromptText.regex(#"^\s*[/／]([^\s/／]*)\z"#)

  /// The one that ends at the caret, if any. `before` is the text up to there, in which a chip is one character
  /// (`NSTextAttachment.character`).
  public init?(before: String) {
    let string = before as NSString
    let chip = string.range(of: "\u{FFFC}", options: .backwards)
    let start = chip.location == NSNotFound ? 0 : NSMaxRange(chip)
    let typed = string.substring(from: start)
    let all = NSRange(location: 0, length: typed.utf16.count)
    // After a chip, the message has started.
    for (kind, pattern) in [(Kind.skill, Self.skill), (.file, Self.file)] where kind == .file || start == 0 {
      guard let query = pattern.firstMatch(in: typed, range: all)?.range(at: 1) else { continue }
      self.kind = kind
      self.query = (typed as NSString).substring(with: query)
      range = NSRange(location: start + query.location - 1, length: query.length + 1)
      return
    }
    return nil
  }

  /// The spaces that a mention in its place needs in `text`: apart from what touches it, and to go on typing after.
  public func gaps(in text: String) -> (before: String, after: String) {
    let string = text as NSString
    let last = string.substring(to: range.location).last
    let next = string.substring(from: NSMaxRange(range)).first
    return (last?.isWhitespace ?? true ? "" : " ", next?.isWhitespace ?? false ? "" : " ")
  }
}

/// A file or folder of a worktree, by its path in it.
public struct FileEntry: Decodable, Hashable, Sendable {
  public enum Kind: String, Decodable, Sendable { case file, directory }

  public let path: String
  public let kind: Kind

  public init(path: String, kind: Kind) {
    self.path = path
    self.kind = kind
  }

  /// `path` as one label for each level of a tree. The outer folders of a deep one share the first.
  public var levels: [String] {
    let parts = path.split(separator: "/").map(String.init)
    let joined = max(1, parts.count - 5)
    return [parts.prefix(joined).joined(separator: "/")] + parts.dropFirst(joined)
  }
}

public struct ProviderSkill: Decodable, Hashable, Sendable {
  public let name: String
  public let description: String
  /// It comes with the agent, rather than from the user, the project or a plugin.
  public let builtin: Bool

  public init(name: String, description: String, builtin: Bool) {
    self.name = name
    self.description = description
    self.builtin = builtin
  }
}
