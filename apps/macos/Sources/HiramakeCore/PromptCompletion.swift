import Foundation
import Observation

/// Where the files, threads and skills to pick from come from.
public protocol PromptSource: Sendable {
  /// Those with `query` in their title, repository or branch, the one that last got a reply first, but not that with the id
  /// `own`.
  func threads(matching query: String, except own: String) async throws -> [FoundThread]
  func files(in cwd: String, matching query: String) async throws -> [FileEntry]
  /// Those the server read last, at once and however old. `current` waits until they are read again if they are old.
  func skills(of provider: ProviderKind, in cwd: String, current: Bool) async throws -> [ProviderSkill]
}

/// A thread to name in a message, with what tells it from others.
public struct FoundThread: Decodable, Hashable, Sendable {
  public struct Reply: Decodable, Hashable, Sendable {
    /// Its start, in Markdown.
    public let text: String
    /// In ISO 8601.
    public let at: String
  }

  public let threadId: String
  public let title: String
  public let provider: ProviderKind
  /// The name of its repository's folder.
  public let repository: String
  public let branch: String?
  public let running: Bool
  /// Nil before its agent has said anything.
  public let lastReply: Reply?

  public var name: ThreadName { ThreadName(threadId: threadId, title: title, provider: provider) }

  /// Where it runs.
  public var place: String { [repository, branch].compactMap(\.self).joined(separator: " · ") }

  /// Whether it is at work, or how long before `now` it last was.
  public func activity(at now: Date, in language: AppLanguage = .fallback) -> String? {
    if running { return language.strings.common.running }
    guard let lastReply,
      let date = try? Date(lastReply.at, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    else { return nil }
    return agoLabel(date, now: now, in: language)
  }
}

/// As the page has it (`agoLabel.ts`): the time since `date`, in days of the calendar from 24 hours on, or its
/// day once that is a week ago.
func agoLabel(_ date: Date, now: Date, in language: AppLanguage = .fallback) -> String {
  let s = language.strings.time
  let minutes = Int(now.timeIntervalSince(date)) / 60
  let hours = minutes / 60
  if minutes < 1 { return s.justNow }
  if hours < 1 { return s.minutesAgo(count: minutes) }
  if hours < 24 { return s.hoursAgo(count: hours) }
  let calendar = Calendar.current
  let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day!
  if days < 7 { return s.daysAgo(count: days) }
  let day = calendar.dateComponents([.month, .day], from: date)
  return "\(day.month!)/\(day.day!)"
}

/// A choice in the menu.
public enum PromptSuggestion: Hashable, Sendable {
  case thread(FoundThread)
  case terminal(TerminalName)
  case model(ProviderKind, ModelMenu.Model)
  case file(FileEntry)
  case skill(ProviderSkill)

  /// What picking it writes.
  public var mention: PromptMention {
    switch self {
    case .thread(let thread): PromptMention(thread.name)
    case .terminal(let terminal): PromptMention(terminal)
    case .model(let provider, let model): PromptMention(model, of: provider)
    case .file(let entry): PromptMention(entry)
    case .skill(let skill): PromptMention(skill)
    }
  }
}

/// The menu of the text box. Typing `@` offers the threads to refer to, the terminals to have read, the models to hand
/// work to and the folder's files, and `/` at the start of the message the agent's skills. It is open while `trigger` is
/// there.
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
  @ObservationIgnored public var language: AppLanguage = .fallback
  /// Where the trigger starts that the menu was closed on. Typing on doesn't open it again.
  @ObservationIgnored private var dismissedAt: Int?
  @ObservationIgnored private var search: Task<Void, Never>?

  public init() {}

  public var picked: PromptSuggestion? {
    trigger != nil && suggestions.indices.contains(highlighted) ? suggestions[highlighted] : nil
  }

  /// The text has changed. `before` is what is before the caret, nil while text is selected. The message is written in
  /// the thread with the id `own`, which is not offered.
  public func typed(
    before: String?, in own: String, provider: ProviderKind, cwd: String, terminals: [TerminalName] = [],
    models: [ModelMenu.Agent] = []
  ) {
    let next = before.flatMap(PromptTrigger.init(before:))
    if let next, next.range.location == dismissedAt { return show(nil) }
    dismissedAt = nil
    show(next)
    guard let next else { return }
    let named = next.kind == .file ? Self.match(terminals, next.query) + Self.match(models, next.query) : []
    find(next, in: own, provider: provider, cwd: cwd, named: named)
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

  /// Until they are found, those of the text before stay. The terminals and models (`named`) are known, and there before
  /// the rest.
  private func find(
    _ trigger: PromptTrigger, in own: String, provider: ProviderKind, cwd: String, named: [PromptSuggestion]
  ) {
    search?.cancel()
    guard let source else { return }
    if suggestions.isEmpty {
      suggestions = named
      notice = named.isEmpty ? language.strings.common.loading : nil
    }
    search = Task { [weak self] in
      var known = named
      do {
        switch trigger.kind {
        case .file:
          async let files = source.files(in: cwd, matching: trigger.query)
          // Without them, the rest is still there to pick from.
          let threads = (try? await source.threads(matching: trigger.query, except: own)) ?? []
          let count = trigger.query.isEmpty ? Self.threadsAtFirst : Self.maxThreads
          known = threads.prefix(count).map(PromptSuggestion.thread) + named
          self?.offer(
            known + (try await files).map(PromptSuggestion.file),
            nothing: (self?.language ?? .fallback).strings.composer.noSuggestions, keeping: self?.moved)
        case .skill:
          let skills = try await source.skills(of: provider, in: cwd, current: false)
          self?.offer(skills, matching: trigger.query)
          // If they can't be read again, those that are known stay.
          guard let current = try? await source.skills(of: provider, in: cwd, current: true), current != skills
          else { return }
          self?.offer(current, matching: trigger.query, keeping: self?.picked)
        }
      } catch {
        guard !Task.isCancelled, let self else { return }
        suggestions = known
        notice = known.isEmpty ? error.localizedDescription : nil
        highlighted = min(highlighted, max(known.count - 1, 0))
      }
    }
  }

  private func offer(_ skills: [ProviderSkill], matching query: String, keeping picked: PromptSuggestion? = nil) {
    let found = Self.match(skills, query).map(PromptSuggestion.skill)
    offer(found, nothing: language.strings.composer.noSkills, keeping: picked)
  }

  /// Shows what a search has found, unless there is another one by now. The highlight stays on `picked` if it is there.
  private func offer(_ found: [PromptSuggestion], nothing: String, keeping picked: PromptSuggestion? = nil) {
    guard !Task.isCancelled else { return }
    let kept = picked.flatMap(found.firstIndex(of:))
    suggestions = found
    highlighted = kept ?? min(highlighted, max(found.count - 1, 0))
    notice = found.isEmpty ? nothing : nil
  }

  /// The one the user has moved to: threads that come in above the terminals and models leave the highlight on it.
  private var moved: PromptSuggestion? { highlighted == 0 ? nil : picked }

  /// How many threads, terminals, and models of each provider, are offered before anything is typed, so that there is room for files
  /// below them.
  private static let threadsAtFirst = 3
  private static let terminalsAtFirst = 3
  private static let modelsAtFirst = 2
  private static let maxThreads = 5

  /// The terminals that `query` is the start of, of a word in the title, of the title without its spaces, of the name or
  /// of the whole mention.
  static func match(_ terminals: [TerminalName], _ query: String) -> [PromptSuggestion] {
    let query = query.lowercased()
    let found = terminals.filter { terminal in
      let title = terminal.title.lowercased()
      let whole = [title.filter { $0 != " " }, terminal.name, String(PromptMention(terminal).text.dropFirst())]
      return title.split(separator: " ").contains { $0.hasPrefix(query) }
        || whole.contains { $0.lowercased().hasPrefix(query) }
    }
    return (query.isEmpty ? found.prefix(terminalsAtFirst) : found[...]).map(PromptSuggestion.terminal)
  }

  /// The models that `query` is the start of, of a word in the name or the id, of the name without its spaces, or of the
  /// whole mention.
  static func match(_ agents: [ModelMenu.Agent], _ query: String) -> [PromptSuggestion] {
    let query = query.lowercased()
    return agents.flatMap { agent in
      let offered = query.isEmpty ? agent.models.prefix(modelsAtFirst) : agent.models[...]
      return offered.filter { model in
        let mention = PromptMention(model, of: agent.provider).text
        let name = model.label.lowercased()
        let words = name.split(separator: " ") + model.value.lowercased().split { "-/".contains($0) }
        let whole = [name.filter { $0 != " " }, model.value.lowercased(), String(mention.dropFirst())]
        return words.contains { $0.hasPrefix(query) } || whole.contains { $0.hasPrefix(query) }
      }.map { PromptSuggestion.model(agent.provider, $0) }
    }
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
