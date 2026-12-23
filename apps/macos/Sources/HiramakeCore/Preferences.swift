import Foundation
import Observation

public enum Theme: String, CaseIterable, Identifiable, Sendable {
  case light, dark, system

  public var id: Self { self }

  public var label: String {
    switch self {
    case .light: "ライト"
    case .dark: "ダーク"
    case .system: "システム"
    }
  }
}

/// The keys that send a message. The names are the UI's (`apps/ui/src/state/SendKey.ts`).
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

  public var lineBreakLabel: String {
    switch self {
    case .modEnter: "Enter"
    case .enter: "Shift+Enter"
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
  public var sendKey: SendKey {
    didSet { save(sendKey.rawValue, "sendKey") }
  }

  /// Has every kind.
  public private(set) var notices: [ThreadNotice.Kind: NoticeSetting] {
    didSet {
      for (kind, setting) in notices where setting != oldValue[kind] {
        defaults.set(setting.isOn, forKey: "notices.\(kind.rawValue).isOn")
        defaults.set(setting.sound.rawValue, forKey: "notices.\(kind.rawValue).sound")
      }
      onChange()
    }
  }

  public subscript(kind: ThreadNotice.Kind) -> NoticeSetting {
    get { notices[kind] ?? NoticeSetting() }
    set { notices[kind] = newValue }
  }

  /// Called after each change.
  @ObservationIgnored public var onChange: () -> Void = {}
  @ObservationIgnored private let defaults: UserDefaults

  public init(_ defaults: UserDefaults = .standard) {
    self.defaults = defaults
    theme = defaults.string(forKey: "theme").flatMap(Theme.init) ?? .system
    sendKey = defaults.string(forKey: "sendKey").flatMap(SendKey.init) ?? .modEnter
    notices = Dictionary(
      uniqueKeysWithValues: ThreadNotice.Kind.allCases.map { kind in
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
