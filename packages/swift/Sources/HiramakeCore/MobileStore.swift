import Foundation
import Observation

/// The requests of the page of the phones (`ServerClient`).
public protocol MobileServer: Sendable {
  func mobile() async throws -> MobileState
  func update(_ change: MobileChange) async throws -> MobileState
  func startPairing() async throws -> Pairing
  func stopPairing() async throws
  func renameDevice(_ id: MobileDevice.ID, to name: String) async throws -> MobileState
  func removeDevice(_ id: MobileDevice.ID) async throws -> MobileState
}

/// Which phones may use this Mac's hiramake, for the page of the settings.
@MainActor
@Observable
public final class MobileStore {
  /// Nil until the server has told it.
  public private(set) var state: MobileState?
  /// The link that is shown.
  public private(set) var pairing: Pairing?
  /// Why the last thing could not be done.
  public private(set) var error: String?

  @ObservationIgnored private var server: (any MobileServer)?
  /// Counts the changes: what was read before the last of them is out of date.
  @ObservationIgnored private var changes = 0
  @ObservationIgnored private var devicesBefore: Set<MobileDevice.ID> = []

  public init() {}

  public func connect(to server: (any MobileServer)?) {
    self.server = server
    state = nil
    pairing = nil
    error = nil
  }

  /// Follows the state until the task is cancelled: a phone may come in, or the network change.
  public func follow(every interval: Duration = .seconds(1)) async {
    while !Task.isCancelled {
      await reload()
      try? await Task.sleep(for: interval)
    }
  }

  func reload() async {
    let before = changes
    guard let server, let state = try? await server.mobile(), changes == before else { return }
    show(state)
  }

  private func show(_ state: MobileState) {
    if self.state != state { self.state = state }
    // The code was used, or there is no port to use it on.
    if pairing != nil, !state.enabled || state.devices.contains(where: { !devicesBefore.contains($0.id) }) {
      pairing = nil
    }
  }

  @discardableResult
  public func save(_ change: MobileChange) async -> Bool { await perform { try await $0.update(change) } }

  public func rename(_ device: MobileDevice, to name: String) async {
    await perform { try await $0.renameDevice(device.id, to: name) }
  }

  public func remove(_ device: MobileDevice) async {
    await perform { try await $0.removeDevice(device.id) }
  }

  @discardableResult
  private func perform(_ request: (any MobileServer) async throws -> MobileState) async -> Bool {
    guard let server else { return false }
    changes += 1
    defer { changes += 1 }
    do {
      show(try await request(server))
      error = nil
      return true
    } catch {
      self.error = error.localizedDescription
      return false
    }
  }

  /// Shows a new link, in place of any before.
  public func startPairing() async {
    guard let server else { return }
    do {
      let next = try await server.startPairing()
      devicesBefore = Set(state?.devices.map(\.id) ?? [])
      pairing = next
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }

  public func stopPairing() {
    guard pairing != nil else { return }
    pairing = nil
    Task { [server] in try? await server?.stopPairing() }
  }
}
