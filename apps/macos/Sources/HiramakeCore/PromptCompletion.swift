import Foundation
import Observation

/// Where the files and skills to pick from come from.
public protocol PromptSource: Sendable {
  func files(in cwd: String, matching query: String) async throws -> [FileEntry]
  func skills(of provider: ProviderKind, in cwd: String) async throws -> [ProviderSkill]
}

/// A choice in the menu.
public enum PromptSuggestion: Hashable, Sendable {
  case file(FileEntry)
  case skill(ProviderSkill)

  /// What picking it writes.
  public var mention: PromptMention {
    switch self {
    case .file(let entry): PromptMention(entry)
    case .skill(let skill): PromptMention(skill)
    }
  }
}

/// The menu of the text box. Typing `@` offers the folder's files, and `/` at the start of the message the agent's
/// skills. It is open while `trigger` is there.
@MainActor
@Observable
public final class PromptCompletion {
  public private(set) var trigger: PromptTrigger?
  public private(set) var suggestions: [PromptSuggestion] = []
  /// Shown in place of suggestions: that they load, why they didn't, or that nothing matches.
  public private(set) var notice: String?
  /// The index the keys act on.
  public private(set) var highlighted = 0

  @ObservationIgnored public var source: (any PromptSource)?
  /// Where the trigger starts that the menu was closed on. Typing on doesn't open it again.
  @ObservationIgnored private var dismissedAt: Int?
  @ObservationIgnored private var search: Task<Void, Never>?
  @ObservationIgnored private var skills: Skills?
  @ObservationIgnored private let now: () -> Date

  /// Each time they are read an agent starts, so they are kept for a while.
  private struct Skills {
    let provider: ProviderKind
    let cwd: String
    let readAt: Date
    let all: [ProviderSkill]
  }

  public init(now: @escaping () -> Date = { Date() }) {
    self.now = now
  }

  public var picked: PromptSuggestion? {
    trigger != nil && suggestions.indices.contains(highlighted) ? suggestions[highlighted] : nil
  }

  /// The text has changed. `before` is what is before the caret, nil while text is selected.
  public func typed(before: String?, provider: ProviderKind, cwd: String) {
    let next = before.flatMap(PromptTrigger.init(before:))
    if let next, next.range.location == dismissedAt { return show(nil) }
    dismissedAt = nil
    show(next)
    guard let next else { return }
    find(next, provider: provider, cwd: cwd)
  }

  /// The caret has moved. Out of the trigger it closes the menu, and into one it doesn't open it.
  public func movedCaret(before: String?) {
    guard let trigger, before?.utf16.count != NSMaxRange(trigger.range) else { return }
    show(nil)
  }

  public func move(by step: Int) {
    guard !suggestions.isEmpty else { return }
    highlighted = (highlighted + step + suggestions.count) % suggestions.count
  }

  public func highlight(_ index: Int) {
    if highlighted != index { highlighted = index }
  }

  /// The user wants no menu for this trigger.
  public func dismiss() {
    dismissedAt = trigger?.range.location
    show(nil)
  }

  public func close() {
    show(nil)
  }

  private func show(_ next: PromptTrigger?) {
    if next?.kind != trigger?.kind {
      suggestions = []
      notice = nil
    }
    if next == nil { search?.cancel() }
    if trigger != next { trigger = next }
    if highlighted != 0 { highlighted = 0 }
  }

  /// Until they are found, those of the text before stay.
  private func find(_ trigger: PromptTrigger, provider: ProviderKind, cwd: String) {
    search?.cancel()
    guard let source else { return }
    if suggestions.isEmpty { notice = "読み込み中…" }
    search = Task { [weak self] in
      do {
        let found: [PromptSuggestion]
        switch trigger.kind {
        case .file:
          found = try await source.files(in: cwd, matching: trigger.query).map(PromptSuggestion.file)
        case .skill:
          guard let all = try await self?.readSkills(from: source, provider: provider, cwd: cwd) else { return }
          found = Self.match(all, trigger.query).map(PromptSuggestion.skill)
        }
        guard !Task.isCancelled, let self else { return }
        suggestions = found
        highlighted = min(highlighted, max(found.count - 1, 0))
        let nothing = trigger.kind == .file ? "一致するファイルやフォルダはありません" : "一致するスキルはありません"
        notice = found.isEmpty ? nothing : nil
      } catch {
        guard !Task.isCancelled, let self else { return }
        suggestions = []
        notice = error.localizedDescription
      }
    }
  }

  private func readSkills(
    from source: any PromptSource, provider: ProviderKind, cwd: String
  ) async throws -> [ProviderSkill] {
    if let skills, skills.provider == provider, skills.cwd == cwd, now().timeIntervalSince(skills.readAt) < 60 {
      return skills.all
    }
    let all = try await source.skills(of: provider, in: cwd)
    skills = Skills(provider: provider, cwd: cwd, readAt: now(), all: all)
    return all
  }

  /// Best first: by how the name starts, then by what it has in it, then by the description.
  static func match(_ skills: [ProviderSkill], _ query: String) -> [ProviderSkill] {
    let query = query.lowercased()
    let ranked = skills.map { skill in
      let name = skill.name.lowercased()
      let rank =
        query.isEmpty || name.hasPrefix(query)
        ? 0 : name.contains(query) ? 1 : skill.description.lowercased().contains(query) ? 2 : 3
      return (skill, rank)
    }
    return (0..<3).flatMap { rank in ranked.filter { $0.1 == rank }.map(\.0) }
  }
}
