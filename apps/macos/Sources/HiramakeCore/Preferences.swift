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

  public var label: String {
    switch self {
    case .steer: "追加指示"
    case .queue: "キュー"
    }
  }

  /// What sending a message does, to end a sentence with, to go on from, and on a button.
  public var effect: String {
    switch self {
    case .steer: "追加指示として送ります"
    case .queue: "キューに追加します"
    }
  }

  public var action: String {
    switch self {
    case .steer: "追加指示として送る"
    case .queue: "キューに追加する"
    }
  }

  public var title: String {
    switch self {
    case .steer: "追加指示として送る"
    case .queue: "キューに追加"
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

  public var followUp: FollowUp {
    didSet { save(followUp.rawValue, "followUp") }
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
    followUp = defaults.string(forKey: "followUp").flatMap(FollowUp.init) ?? .steer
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
