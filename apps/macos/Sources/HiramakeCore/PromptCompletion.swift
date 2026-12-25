import Foundation
import Observation

/// Where the files and skills to pick from come from.
public protocol PromptSource: Sendable {
  func files(in cwd: String, matching query: String) async throws -> [FileEntry]
  /// Those the server read last, at once and however old. `current` waits until they are read again if they are old.
  func skills(of provider: ProviderKind, in cwd: String, current: Bool) async throws -> [ProviderSkill]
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

  public init() {}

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
        switch trigger.kind {
        case .file:
          let found = try await source.files(in: cwd, matching: trigger.query)
          self?.offer(found.map(PromptSuggestion.file), nothing: "一致するファイルやフォルダはありません")
        case .skill:
          let known = try await source.skills(of: provider, in: cwd, current: false)
          self?.offer(known, matching: trigger.query)
          // If they can't be read again, those that are known stay.
          guard let current = try? await source.skills(of: provider, in: cwd, current: true), current != known
          else { return }
          self?.offer(current, matching: trigger.query, keeping: self?.picked)
        }
      } catch {
        guard !Task.isCancelled, let self else { return }
        suggestions = []
        notice = error.localizedDescription
      }
    }
  }

  private func offer(_ skills: [ProviderSkill], matching query: String, keeping picked: PromptSuggestion? = nil) {
    let found = Self.match(skills, query).map(PromptSuggestion.skill)
    offer(found, nothing: "一致するスキルはありません", keeping: picked)
  }

  /// Shows what a search has found, unless there is another one by now. The highlight stays on `picked` if it is there.
  private func offer(_ found: [PromptSuggestion], nothing: String, keeping picked: PromptSuggestion? = nil) {
    guard !Task.isCancelled else { return }
    let kept = picked.flatMap(found.firstIndex(of:))
    suggestions = found
    highlighted = kept ?? min(highlighted, max(found.count - 1, 0))
    notice = found.isEmpty ? nothing : nil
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
