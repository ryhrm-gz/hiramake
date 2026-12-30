import Foundation

/// How much of what an agent can keep in mind of a thread is taken, in tokens, as the page tells it with the composer
/// (`packages/protocol/src/index.ts`).
public struct ContextUsage: Decodable, Equatable, Sendable {
  public struct Parts: Decodable, Equatable, Sendable {
    /// The calls of tools and what they gave back.
    public let tools: Int
    public let conversation: Int
    public let system: Int
    /// Memory files, such as CLAUDE.md, and the list of skills.
    public let memory: Int
  }

  /// How soon the user has to think of it.
  public enum Level: Sendable { case normal, high, critical }

  public let usedTokens: Int
  /// Where the agent compacts the conversation, if it says so, and else all that the model takes.
  public let maxTokens: Int
  /// Whether the conversation is compacted by itself at `maxTokens`. Nil for an agent that does not say when it does.
  public let autoCompact: Bool?
  /// Nil for an agent that only tells the total.
  public let parts: Parts?

  /// Of `maxTokens`, from 0 to 1.
  public var fraction: Double { maxTokens > 0 ? min(Double(usedTokens) / Double(maxTokens), 1) : 0 }

  /// 100 only when nothing is left.
  public var percent: Int { Int(fraction * 100) }

  /// A thread goes on after it was compacted, so only one that is not is critical.
  public var level: Level {
    guard percent >= 90 else { return .normal }
    return autoCompact == false ? .critical : .high
  }

  /// Whether there is so little left that the number is shown without being asked for.
  public var showsPercent: Bool { percent >= 75 }

  /// What `maxTokens` stands for.
  public func limitText(in language: AppLanguage) -> String {
    let s = language.strings.context
    let amount = "\(Self.tokenText(usedTokens)) / \(Self.tokenText(maxTokens))"
    return switch autoCompact {
    case true?: s.autoCompactAt(amount: amount)
    case false?: s.autoCompactOff(amount: amount)
    case nil: s.tokens(amount: amount)
    }
  }

  /// `950`, `24k` or `1.2M`, as the page has it (`formatTokens`).
  public static func tokenText(_ tokens: Int) -> String {
    if tokens < 1000 { return "\(tokens)" }
    let thousands = Int((Double(tokens) / 1000).rounded())
    if thousands < 1000 { return "\(thousands)k" }
    let millions = String(format: "%.1f", Double(tokens) / 1_000_000)
    return "\(millions.hasSuffix(".0") ? String(millions.dropLast(2)) : millions)M"
  }
}
