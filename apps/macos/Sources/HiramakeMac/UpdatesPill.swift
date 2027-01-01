import Observation

/// What the toolbar's button for updates shows at a glance: of the app itself and of the agents' CLIs, which share it.
@MainActor
@Observable
public final class UpdatesPill {
  public enum Status: Equatable, Sendable {
    case available
    case running
    /// The app restarts once its threads are done: so many still run.
    case waiting(Int)
    case failed
    case done
  }

  public let app: AppUpdateModel
  public let clis: CliUpdateToolbarModel

  public init(app: AppUpdateModel, clis: CliUpdateToolbarModel) {
    self.app = app
    self.clis = clis
  }

  public var isOpen: Bool {
    get { clis.isOpen }
    set {
      clis.isOpen = newValue
      app.isOpen = newValue
    }
  }

  public var isVisible: Bool { app.isVisible || clis.isVisible }

  /// What goes on comes first, then what the user has to do.
  public var status: Status {
    if app.isBusy || clis.isRunning { return .running }
    if app.phase == .waiting { return .waiting(app.runningThreads ?? 0) }
    if app.hasFailed || !clis.failedProviders.isEmpty { return .failed }
    return app.phase == .ready || !clis.activeProviders.isEmpty ? .available : .done
  }
}
