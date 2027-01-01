import Foundation
import HiramakeCore
import HiramakeMac
import Testing

@MainActor
struct UpdatesPillTests {
  private let app: AppUpdateModel
  private let pill: UpdatesPill

  init() throws {
    let defaults = try #require(UserDefaults(suiteName: "UpdatesPillTests-\(UUID().uuidString)"))
    app = AppUpdateModel(version: "0.1.0", defaults: defaults)
    pill = UpdatesPill(app: app, clis: CliUpdateToolbarModel(store: SettingsStore()))
  }

  @Test func tellsHowTheAppsUpdateGoes() {
    #expect(!pill.isVisible)
    _ = app.check()
    #expect(pill.isVisible && pill.status == .running)
    app.fail("offline")
    #expect(pill.status == .failed)
    _ = app.check()
    app.isReady(AppRelease(version: "0.2.0")) {}
    #expect(pill.status == .available)
    app.restartWhenIdle()
    #expect(pill.status == .waiting(0))
    app.stopWaiting()
    #expect(pill.status == .available)
  }

  @Test func isGoneOnceTheUserHasReadThatThereIsNone() {
    pill.isOpen = true
    _ = app.check()
    app.foundNone()
    #expect(pill.isVisible && pill.status == .done)
    pill.isOpen = false
    #expect(!pill.isVisible)
  }
}
