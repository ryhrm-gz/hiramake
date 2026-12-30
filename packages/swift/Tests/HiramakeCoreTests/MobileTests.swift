import Foundation
import Testing

@testable import HiramakeCore

private struct Fixture: Decodable {
  let states: [MobileState]
  let pairing: Pairing
  let paired: Paired
  let host: MobileHost
  let push: PushAddress
  let folder: HostFolder
}

private func fixture() throws -> Fixture {
  try JSONDecoder.withTimes.decode(Fixture.self, from: fixtureData("mobile"))
}

@Test func thePhonesAreReadAsTheServerSendsThem() throws {
  let fixture = try fixture()
  let (ready, failed) = (fixture.states[0], fixture.states[1])
  #expect(ready.status == .ready && ready.devices.map(\.name) == ["iPhone 17"])
  #expect(ready.connectionLabel(in: .en) == "Local and remote" && failed.connectionLabel(in: .en) == "Not connected")
  #expect(ready.notifyAfter == 2 && failed.notifyAfter == nil && failed.error != nil)
  #expect(MobileState.notifyLabel(2, in: .ja) == "離席から 2 分後")
  #expect(fixture.push == PushAddress(
    token: Data([0, 255, 16, 171, 0, 255, 16, 171]), topic: "com.hiramake.ios", sandbox: true, kinds: NoticeKind.allCases))
}

@Test func theChangesAreSentAsTheServerReadsThem() throws {
  let changes: [MobileChange] = [
    .enabled(true), .computerName("Home"), .notifyAfter(5), .notifyAfter(nil),
    .pushKey(keyId: "ABCDE12345", teamId: "TEAM123456", key: "-----BEGIN PRIVATE KEY-----"), .removePushKey,
  ]
  let sent = try JSONSerialization.jsonObject(with: JSONEncoder().encode(changes)) as? NSArray
  let all = try JSONSerialization.jsonObject(with: fixtureData("mobile")) as? [String: Any]
  #expect(sent == all?["changes"] as? NSArray)
}

@Test func aPairingLinkSaysWhereTheMacIs() throws {
  let pairing = try fixture().pairing
  let link = try #require(PairingLink("  \(pairing.link)\n"))
  #expect(link.computerName == "Mac mini" && link.code == "c0de")
  #expect(link.address == MobileAddress(hosts: ["192.168.1.20", "mac-mini.local", "100.64.0.9"], port: 4110, key: "abc-_"))
  for other in ["", "hiramake://thread/1", "https://pair?host=a&port=1&key=k&code=c", "hiramake://pair?host=a&port=99999&key=k&code=c", "hiramake://pair?port=1&key=k&code=c"] {
    #expect(PairingLink(other) == nil)
  }
  #expect(pairing.timeLeft(at: pairing.expiresAt.addingTimeInterval(-590)) == "9:50")
  #expect(pairing.timeLeft(at: pairing.expiresAt) == nil)
}

private actor FakeServer: MobileServer {
  struct Refused: LocalizedError { var errorDescription: String? { "no" } }
  var states: [MobileState]
  let link: Pairing
  var refuses = false
  private(set) var stopped = 0

  init(_ states: [MobileState], _ link: Pairing) {
    self.states = states
    self.link = link
  }

  func become(_ state: MobileState) { states = [state] }
  func refuse() { refuses = true }
  func mobile() -> MobileState { states[0] }
  func update(_ change: MobileChange) throws -> MobileState { if refuses { throw Refused() } else { states[0] } }
  func startPairing() -> Pairing { link }
  func stopPairing() { stopped += 1 }
  func renameDevice(_ id: String, to name: String) -> MobileState { states[0] }
  func removeDevice(_ id: String) -> MobileState { states[0] }
}

@MainActor
@Test func theLinkGoesOnceAPhoneHasComeIn() async throws {
  let fixture = try fixture()
  let empty = MobileState(
    enabled: true, status: .ready, error: nil, computerName: "Mac", local: nil, tailscale: nil, notifyAfter: nil,
    pushKey: nil, devices: [])
  let server = FakeServer([empty], fixture.pairing)
  let store = MobileStore()
  store.connect(to: server)
  await store.reload()
  await store.startPairing()
  await store.reload()
  #expect(store.pairing == fixture.pairing)
  await server.become(fixture.states[0])
  await store.reload()
  #expect(store.pairing == nil && store.state?.devices.count == 1)
  // One that was there before is no reason to close it.
  await store.startPairing()
  await store.reload()
  #expect(store.pairing != nil)
  await server.refuse()
  #expect(await store.save(.enabled(false)) == false)
  #expect(store.error == "no")
}
