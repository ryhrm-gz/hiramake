import Foundation

// The phones that may use this Mac's hiramake (`packages/protocol/src/mobile.ts`). `test/protocol.test.ts` checks that
// both sides have the same.

/// A phone that was let in.
public struct MobileDevice: Decodable, Equatable, Identifiable, Sendable {
  public let deviceId: String
  public let name: String
  public let pairedAt: Date
  public let lastSeenAt: Date

  public var id: String { deviceId }
}

/// The user's key for Apple's push service, without the key itself.
public struct PushKey: Decodable, Equatable, Sendable {
  public let keyId: String
  public let teamId: String
}

public struct MobileState: Decodable, Equatable, Sendable {
  public enum Status: String, Decodable, CaseIterable, Sendable { case off, starting, ready, failed }

  /// After how many minutes away from the Mac the phone is told. Nil is never.
  public static let notifyChoices: [Int?] = [0, 1, 2, 5, 10, nil]

  public let enabled: Bool
  public let status: Status
  /// Why it `failed`.
  public let error: String?
  /// What the phone calls this Mac.
  public let computerName: String
  /// This Mac's address in the local network, and in the user's tailnet.
  public let local: String?
  public let tailscale: String?
  public let notifyAfter: Int?
  public let pushKey: PushKey?
  public let devices: [MobileDevice]

  /// The ways that a phone can reach this Mac now.
  public func connectionLabel(in language: AppLanguage) -> String {
    let s = language.strings.devices
    return switch (local, tailscale) {
    case (.some, .some): s.connectionBoth
    case (.some, nil): s.connectionLocal
    case (nil, .some): s.connectionRemote
    case (nil, nil): s.connectionNone
    }
  }

  public static func notifyLabel(_ minutes: Int?, in language: AppLanguage) -> String {
    let s = language.strings.devices
    return switch minutes {
    case nil: s.notifyOff
    case 0: s.notifyNow
    case .some(let minutes): s.notifyAfter(count: minutes)
    }
  }
}

/// One change of the user's.
public enum MobileChange: Equatable, Sendable {
  case enabled(Bool)
  /// A blank one is the system's.
  case computerName(String)
  case notifyAfter(Int?)
  /// `key` is what is in the `.p8` file.
  case pushKey(keyId: String, teamId: String, key: String)
  case removePushKey
}

extension MobileChange: Encodable {
  private enum CodingKeys: String, CodingKey { case enabled, computerName, notifyAfter, pushKey }
  private enum KeyFields: String, CodingKey { case keyId, teamId, key }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    switch self {
    case .enabled(let isOn): try container.encode(isOn, forKey: .enabled)
    case .computerName(let name): try container.encode(name, forKey: .computerName)
    case .notifyAfter(let minutes): try container.encode(minutes, forKey: .notifyAfter)
    case .pushKey(let keyId, let teamId, let key):
      var fields = container.nestedContainer(keyedBy: KeyFields.self, forKey: .pushKey)
      try fields.encode(keyId, forKey: .keyId)
      try fields.encode(teamId, forKey: .teamId)
      try fields.encode(key, forKey: .key)
    case .removePushKey: try container.encodeNil(forKey: .pushKey)
    }
  }
}

/// A link that lets one phone in, once and until `expiresAt`.
public struct Pairing: Decodable, Equatable, Sendable {
  public let link: String
  public let expiresAt: Date

  /// What is left of it, as `9:50`. Nil once it is over.
  public func timeLeft(at now: Date) -> String? {
    let seconds = Int(expiresAt.timeIntervalSince(now).rounded(.up))
    return seconds > 0 ? "\(seconds / 60):\(String(format: "%02d", seconds % 60))" : nil
  }
}

/// What is in a pairing link: how to find the Mac and to know it is that one, and the code to be let in with.
public struct PairingLink: Equatable, Sendable {
  public let computerName: String
  public let address: MobileAddress
  public let code: String

  public static let schemes = ["hiramake", "hiramake-dev"]

  /// Nil for any other link.
  public init?(_ text: String) {
    guard let components = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
      let scheme = components.scheme, Self.schemes.contains(scheme), components.host == "pair"
    else { return nil }
    let items = components.queryItems ?? []
    func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
    let hosts = items.filter { $0.name == "host" }.compactMap(\.value)
    guard let port = value("port").flatMap(UInt16.init), let key = value("key"), let code = value("code"), !hosts.isEmpty
    else { return nil }
    computerName = value("name") ?? "Mac"
    address = MobileAddress(hosts: hosts, port: port, key: key)
    self.code = code
  }
}

/// Where a phone finds the Mac.
public struct MobileAddress: Codable, Equatable, Sendable {
  public var hosts: [String]
  public let port: UInt16
  /// SHA-256 of its certificate, in Base64url.
  public let key: String

  public init(hosts: [String], port: UInt16, key: String) {
    self.hosts = hosts
    self.port = port
    self.key = key
  }
}

/// What a phone is given for the code.
public struct Paired: Decodable, Equatable, Sendable {
  public let deviceId: String
  public let token: String
  public let computerName: String
}

/// Where a phone finds the Mac from now on.
public struct MobileHost: Decodable, Equatable, Sendable {
  public let computerName: String
  public let hosts: [String]
}

/// Where Apple's push service finds the app on a phone.
public struct PushAddress: Codable, Equatable, Sendable {
  public let token: String
  public let topic: String
  public let sandbox: Bool
  /// What the user wants to hear of there.
  public let kinds: [NoticeKind]

  public init(token: Data, topic: String, sandbox: Bool, kinds: [NoticeKind]) {
    self.token = token.map { String(format: "%02x", $0) }.joined()
    self.topic = topic
    self.sandbox = sandbox
    self.kinds = kinds
  }
}

/// A folder of the Mac and those in it.
public struct HostFolder: Decodable, Equatable, Sendable {
  public struct Item: Decodable, Equatable, Identifiable, Sendable {
    public let name: String
    public let path: String
    public let isRepository: Bool

    public var id: String { path }
  }

  public let path: String
  /// Nil at the top.
  public let parent: String?
  public let folders: [Item]
}

extension JSONDecoder {
  /// With the server's times, as `2026-12-29T08:22:47.123Z`.
  static var withTimes: JSONDecoder {
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .custom { decoder in
      let text = try decoder.singleValueContainer().decode(String.self)
      return try Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    }
    return decoder
  }
}
