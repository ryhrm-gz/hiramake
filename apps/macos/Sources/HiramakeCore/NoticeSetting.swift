import Foundation

/// What a notification sounds like.
public enum NoticeSound: Hashable, Sendable {
  case none
  /// The system's own for notifications.
  case standard
  /// A file in one of `folders`, by its name there.
  case file(String)

  /// The user's sounds and the system's, both of which the system looks through for a notification's.
  public static let folders = [
    URL.libraryDirectory.appending(path: "Sounds"), URL(filePath: "/System/Library/Sounds"),
  ]

  /// The sounds in `folders`, each by its name.
  public static func files(in folders: [URL] = folders) -> [NoticeSound] {
    let names = folders.flatMap { (try? FileManager.default.contentsOfDirectory(atPath: $0.path)) ?? [] }
    // The kinds that a notification can play.
    let playable = Set(names).filter { ["aiff", "aif", "wav", "caf"].contains(($0 as NSString).pathExtension.lowercased()) }
    return playable.sorted { $0.localizedStandardCompare($1) == .orderedAscending }.map(NoticeSound.file)
  }

  public var label: String {
    switch self {
    case .none: "なし"
    case .standard: "デフォルト"
    case .file(let name): (name as NSString).deletingPathExtension
    }
  }

  /// The file to play it from, if there is one.
  public func url(in folders: [URL] = folders) -> URL? {
    switch self {
    case .none: nil
    case .standard: Self.standardFile
    case .file(let name):
      folders.map { $0.appending(path: name) }.first { FileManager.default.fileExists(atPath: $0.path) }
    }
  }

  /// The system has no way to ask for its sound but a notification. It is the tone "Rebound", whose folder is named
  /// after a set of tones that changes with the system's version.
  private static let standardFile: URL? = {
    let tones = URL(filePath: "/System/Library/PrivateFrameworks/ToneLibrary.framework/Resources/AlertTones/")
      .resolvingSymlinksInPath()
    let files = FileManager.default.enumerator(at: tones, includingPropertiesForKeys: nil)
    return files?.lazy.compactMap { $0 as? URL }.first { $0.lastPathComponent.hasPrefix("Rebound") }
  }()
}

/// As it is kept in the preferences. No file's name has a slash.
extension NoticeSound: RawRepresentable {
  public init(rawValue: String) {
    switch rawValue {
    case "/none": self = .none
    case "/standard": self = .standard
    default: self = .file(rawValue)
    }
  }

  public var rawValue: String {
    switch self {
    case .none: "/none"
    case .standard: "/standard"
    case .file(let name): name
    }
  }
}

/// Whether the user wants to be notified of one kind of notice, and with which sound.
public struct NoticeSetting: Hashable, Sendable {
  public var isOn = true
  public var sound = NoticeSound.standard

  public init(isOn: Bool = true, sound: NoticeSound = .standard) {
    self.isOn = isOn
    self.sound = sound
  }
}
