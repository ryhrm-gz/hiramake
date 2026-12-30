import Foundation
import HiramakeCore
import Security

/// The Mac that this phone is paired with. Its token is in the keychain, and all else in the user defaults.
struct PairedMac: Codable, Equatable {
  var name: String
  var address: MobileAddress

  private static let key = "mac"

  static func load() -> (mac: PairedMac, token: String)? {
    guard let data = UserDefaults.standard.data(forKey: key), let mac = try? JSONDecoder().decode(Self.self, from: data),
      let token = Token.load()
    else { return nil }
    return (mac, token)
  }

  func save() {
    UserDefaults.standard.set(try? JSONEncoder().encode(self), forKey: Self.key)
  }

  static func forget() {
    UserDefaults.standard.removeObject(forKey: key)
    Token.forget()
  }
}

/// With what the Mac knows this phone. It stays on the phone, also in a backup.
enum Token {
  private static let query: [CFString: Any] = [
    kSecClass: kSecClassGenericPassword, kSecAttrService: "com.hiramake.token", kSecAttrAccount: "mac",
  ]

  static func load() -> String? {
    var found: CFTypeRef?
    let asked = query.merging([kSecReturnData: true]) { $1 }
    guard SecItemCopyMatching(asked as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
    return String(data: data, encoding: .utf8)
  }

  static func save(_ token: String) throws {
    forget()
    let item = query.merging([
      kSecValueData: Data(token.utf8), kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]) { $1 }
    let status = SecItemAdd(item as CFDictionary, nil)
    guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
  }

  static func forget() { SecItemDelete(query as CFDictionary) }
}
