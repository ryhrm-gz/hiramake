import Foundation
import HiramakeMac
import Sparkle

/// Finds and installs new versions of the app with Sparkle, and tells `AppUpdateModel` of them, which decides when the
/// app restarts. Sparkle looks by itself and fetches what it finds (`SUAutomaticallyUpdate`). That is then also
/// installed when the app quits.
@MainActor
final class AppUpdater: NSObject {
  private let model: AppUpdateModel
  private var updater: SPUUpdater?
  /// Why Sparkle does not run.
  private var failure: Error?
  /// The user wants the update that Sparkle still has to prepare, and is not to be asked again.
  private var isAgreed = false

  /// Nil in an app that names no feed, as any but a release (`Info.plist`).
  init?(model: AppUpdateModel) {
    guard Bundle.main.object(forInfoDictionaryKey: "SUFeedURL") != nil else { return nil }
    self.model = model
    super.init()
    let updater = SPUUpdater(hostBundle: .main, applicationBundle: .main, userDriver: self, delegate: self)
    do {
      try updater.start()
      self.updater = updater
    } catch {
      failure = error
    }
  }

  /// The user asks for an update.
  func check() {
    guard model.check() else { return }
    guard let updater else { return model.fail(failure?.localizedDescription ?? "") }
    // One that Sparkle is looking for by itself is told of as well, now that the user has asked.
    if !updater.sessionInProgress { updater.checkForUpdates() }
  }
}

extension AppUpdater: SPUUpdaterDelegate {
  func updater(_ updater: SPUUpdater, willDownloadUpdate item: SUAppcastItem, with request: NSMutableURLRequest) {
    model.found(AppRelease(item))
  }

  /// One that was fetched without a word is there. It waits for the user for as long as they like.
  func updater(
    _ updater: SPUUpdater, willInstallUpdateOnQuit item: SUAppcastItem,
    immediateInstallationBlock install: @escaping () -> Void
  ) -> Bool {
    model.isReady(AppRelease(item), install: install)
    return true
  }

  func updater(_ updater: SPUUpdater, didFinishUpdateCycleFor check: SPUUpdateCheck, error: (any Error)?) {
    isAgreed = false
    if let error = error as NSError?, !(error.domain == SUSparkleErrorDomain && error.code == SUError.noUpdateError.rawValue) {
      model.fail(error.localizedDescription)
    } else {
      model.foundNone()
    }
  }
}

/// What Sparkle would show in windows of its own. It comes here when the user has asked for an update, or when one that
/// was fetched needs their password.
extension AppUpdater: SPUUserDriver {
  func show(_ request: SPUUpdatePermissionRequest) async -> SUUpdatePermissionResponse {
    SUUpdatePermissionResponse(automaticUpdateChecks: true, sendSystemProfile: false)
  }

  func showUserInitiatedUpdateCheck(cancellation: @escaping () -> Void) {}

  func showUpdateFound(with item: SUAppcastItem, state: SPUUserUpdateState) async -> SPUUserUpdateChoice {
    if item.isInformationOnlyUpdate { return .dismiss }
    // Fetched at once, as when Sparkle has found it by itself.
    if state.stage == .notDownloaded { return .install }
    await consent(to: AppRelease(item))
    return .install
  }

  func showReadyToInstallAndRelaunch() async -> SPUUserUpdateChoice {
    if !isAgreed, let release = model.release { await consent(to: release) }
    return .install
  }

  /// Until the app is to restart.
  private func consent(to release: AppRelease) async {
    await withCheckedContinuation { continuation in
      var waiting: CheckedContinuation<Void, Never>? = continuation
      model.isReady(release) {
        waiting?.resume()
        waiting = nil
      }
    }
    isAgreed = true
  }

  // Told by the delegate, which hears of it also when the user has not asked.
  func showUpdateNotFoundWithError(_ error: any Error) async {}
  func showUpdaterError(_ error: any Error) async {}

  // The app shows only that it goes on.
  func showUpdateReleaseNotes(with downloadData: SPUDownloadData) {}
  func showUpdateReleaseNotesFailedToDownloadWithError(_ error: any Error) {}
  func showDownloadInitiated(cancellation: @escaping () -> Void) {}
  func showDownloadDidReceiveExpectedContentLength(_ expectedContentLength: UInt64) {}
  func showDownloadDidReceiveData(ofLength length: UInt64) {}
  func showDownloadDidStartExtractingUpdate() {}
  func showExtractionReceivedProgress(_ progress: Double) {}
  func showInstallingUpdate(
    withApplicationTerminated applicationTerminated: Bool, retryTerminatingApplication: @escaping () -> Void
  ) {}
  func showUpdateInstalledAndRelaunched(_ relaunched: Bool) async {}
  func dismissUpdateInstallation() {}
}

extension AppRelease {
  /// The description has a line for each of the notes.
  fileprivate init(_ item: SUAppcastItem) {
    let notes = item.itemDescription?.split(whereSeparator: \.isNewline) ?? []
    self.init(
      version: item.displayVersionString,
      notes: notes.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty },
      page: item.infoURL.flatMap { $0.scheme == "https" ? $0 : nil })
  }
}
