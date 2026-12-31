import Foundation
import Observation

public enum Theme: String, CaseIterable, Identifiable, Sendable {
  case light, dark, system

  public var id: Self { self }

  public func label(in language: AppLanguage) -> String {
    let s = language.strings.preferences
    return switch self {
    case .light: s.themeLight
    case .dark: s.themeDark
    case .system: s.themeSystem
    }
  }
}

/// The keys that send a message. Whichever they are, the other Enters break the line.
public enum SendKey: String, CaseIterable, Identifiable, Sendable {
  case modEnter = "mod-enter"
  case enter

  public var id: Self { self }

  public var label: String {
    switch self {
    case .modEnter: "⌘Enter / ⌃Enter"
    case .enter: "Enter"
    }
  }

  /// The one to name in a sentence.
  public var shortLabel: String {
    switch self {
    case .modEnter: "⌘Enter"
    case .enter: "Enter"
    }
  }

  public var lineBreakLabel: String {
    switch self {
    case .modEnter: "Enter"
    case .enter: "Shift+Enter"
    }
  }
}

/// What becomes of a message sent while a turn runs. The send key does the one that is set, and Tab the other.
public enum FollowUp: String, CaseIterable, Identifiable, Sendable {
  /// The running turn takes it in.
  case steer
  /// It waits until the turn is over.
  case queue

  public var id: Self { self }

  public var other: Self { self == .steer ? .queue : .steer }

  public func label(in language: AppLanguage) -> String {
    let s = language.strings.preferences
    return switch self {
    case .steer: s.followUpSteer
    case .queue: s.followUpQueue
    }
  }

  /// What sending a message does, to end a sentence with, to go on from, and on a button.
  public func effect(in language: AppLanguage) -> String {
    let s = language.strings.preferences
    return switch self {
    case .steer: s.followUpSteerEffect
    case .queue: s.followUpQueueEffect
    }
  }

  public func action(in language: AppLanguage) -> String {
    let s = language.strings.preferences
    return switch self {
    case .steer: s.followUpSteerAction
    case .queue: s.followUpQueueAction
    }
  }

  public func title(in language: AppLanguage) -> String {
    let s = language.strings.preferences
    return switch self {
    case .steer: s.followUpSteerTitle
    case .queue: s.followUpQueueTitle
    }
  }
}

/// How the usage of a plan is told: by what is used of a limit, or by what is left of it.
public enum UsageDisplay: String, CaseIterable, Identifiable, Sendable {
  case used, remaining

  public var id: Self { self }

  public func label(in language: AppLanguage) -> String {
    let s = language.strings.preferences
    return switch self {
    case .used: s.usageUsed
    case .remaining: s.usageRemaining
    }
  }

  public func percent(of window: UsageWindow) -> Int {
    switch self {
    case .used: window.usedPercent
    case .remaining: 100 - window.usedPercent
    }
  }

  /// Where the line is on a bar that shows `percent(of:)`.
  public func percent(of line: UsageStopLine) -> Int {
    switch self {
    case .used: 100 - line.remaining
    case .remaining: line.remaining
    }
  }

  /// The percentage where there is room to say which one it is.
  public func text(of window: UsageWindow, in language: AppLanguage) -> String {
    switch self {
    case .used: "\(percent(of: window))%"
    case .remaining: language.strings.preferences.usageRemainingText(percent: "\(percent(of: window))")
    }
  }
}

/// The settings of this app rather than the server, so they are there before it runs.
@MainActor
@Observable
public final class Preferences {
  public var theme: Theme {
    didSet { save(theme.rawValue, "theme") }
  }
  public var language: AppLanguage {
    didSet { save(language.rawValue, "language") }
  }
  public var sendKey: SendKey {
    didSet { save(sendKey.rawValue, "sendKey") }
  }

  public var followUp: FollowUp {
    didSet { save(followUp.rawValue, "followUp") }
  }

  public var usageDisplay: UsageDisplay {
    didSet { save(usageDisplay.rawValue, "usageDisplay") }
  }

  public var sidebarOptions: SidebarViewOptions {
    didSet {
      guard sidebarOptions != oldValue else { return }
      if let data = try? JSONEncoder().encode(sidebarOptions) {
        defaults.set(data, forKey: "sidebarOptions")
      }
    }
  }

  public var shortcuts: Shortcuts {
    didSet {
      guard shortcuts != oldValue else { return }
      defaults.set(shortcuts.stored, forKey: "shortcuts")
      onChange()
    }
  }

  /// Has every kind.
  public private(set) var notices: [NoticeKind: NoticeSetting] {
    didSet {
      for (kind, setting) in notices where setting != oldValue[kind] {
        defaults.set(setting.isOn, forKey: "notices.\(kind.rawValue).isOn")
        defaults.set(setting.sound.rawValue, forKey: "notices.\(kind.rawValue).sound")
      }
      onChange()
    }
  }

  public subscript(kind: NoticeKind) -> NoticeSetting {
    get { notices[kind] ?? NoticeSetting() }
    set { notices[kind] = newValue }
  }

  /// Whether the user wants to be told of anything at all. A change is for every kind.
  public var isNotifying: Bool {
    get { notices.values.contains(where: \.isOn) }
    set {
      guard newValue != isNotifying else { return }
      notices = notices.mapValues { NoticeSetting(isOn: newValue, sound: $0.sound) }
    }
  }

  /// Whether the user has been through the onboarding, or has closed it.
  public var hasOnboarded: Bool {
    didSet { defaults.set(hasOnboarded, forKey: "hasOnboarded") }
  }

  /// Called after each change of a setting.
  @ObservationIgnored public var onChange: () -> Void = {}
  @ObservationIgnored private let defaults: UserDefaults

  public init(_ defaults: UserDefaults = .standard) {
    self.defaults = defaults
    hasOnboarded = defaults.bool(forKey: "hasOnboarded")
    theme = defaults.string(forKey: "theme").flatMap(Theme.init) ?? .system
    language = defaults.string(forKey: "language").flatMap(AppLanguage.init) ?? .systemDefault
    sendKey = defaults.string(forKey: "sendKey").flatMap(SendKey.init) ?? .modEnter
    followUp = defaults.string(forKey: "followUp").flatMap(FollowUp.init) ?? .steer
    usageDisplay = defaults.string(forKey: "usageDisplay").flatMap(UsageDisplay.init) ?? .used
    sidebarOptions =
      defaults.data(forKey: "sidebarOptions").flatMap { try? JSONDecoder().decode(SidebarViewOptions.self, from: $0) }
      ?? SidebarViewOptions()
    shortcuts = Shortcuts(stored: defaults.dictionary(forKey: "shortcuts") as? [String: [String]] ?? [:])
    notices = Dictionary(
      uniqueKeysWithValues: NoticeKind.allCases.map { kind in
        let sound = defaults.string(forKey: "notices.\(kind.rawValue).sound").map(NoticeSound.init)
        let isOn = defaults.object(forKey: "notices.\(kind.rawValue).isOn") as? Bool
        return (kind, NoticeSetting(isOn: isOn ?? true, sound: sound ?? .standard))
      })
  }

  private func save(_ value: String, _ key: String) {
    defaults.set(value, forKey: key)
    onChange()
  }
}
