import Foundation
import HiramakeCore
import Observation

/// Tracks which CLI updates the toolbar button shows, keeping providers visible while the popover stays open or right
/// after an update finishes.
@MainActor
@Observable
public final class CliUpdateToolbarModel {
  public let store: SettingsStore
  public var isOpen = false {
    didSet {
      guard isOpen != oldValue else { return }
      if isOpen {
        pinnedProviders = Set(visibleProviders)
      } else {
        pinnedProviders = []
        completedProviders = []
      }
    }
  }
  /// Providers kept in the popover while it stays open so rows do not vanish right after finishing.
  private var pinnedProviders: Set<ProviderKind> = []
  /// Providers shown briefly with a check mark when an update finishes while the popover is closed.
  private var completedProviders: [ProviderKind] = []
  @ObservationIgnored private var previouslyRunning: Set<ProviderKind> = []
  @ObservationIgnored private var hideCompletionTask: Task<Void, Never>?
  @ObservationIgnored private let completionHold: Duration

  public init(store: SettingsStore, completionHold: Duration = .milliseconds(1800)) {
    self.store = store
    self.completionHold = completionHold
    Task { [weak self, store] in
      for await updates in Observations({ store.agentCliUpdates }) {
        self?.handleUpdatesChange(updates)
      }
    }
  }

  /// Providers that currently have an update available or are being updated.
  public var activeProviders: [ProviderKind] {
    ProviderKind.allCases.filter { provider in
      store.agentClis[provider]?.hasUpdate == true || store.agentCliUpdates[provider] == .running
    }
  }

  public var failedProviders: [ProviderKind] {
    ProviderKind.allCases.filter { provider in
      if case .failed = store.agentCliUpdates[provider] { return true }
      return false
    }
  }

  /// Providers shown on the toolbar pill and inside the popover.
  public var visibleProviders: [ProviderKind] {
    let shown = pinnedProviders.union(activeProviders).union(failedProviders)
    return shown.isEmpty ? completedProviders : ProviderKind.allCases.filter(shown.contains)
  }

  public var isVisible: Bool { isOpen || !visibleProviders.isEmpty }

  public var isRunning: Bool { store.agentCliUpdates.values.contains(.running) }

  public var isShowingCompletion: Bool {
    activeProviders.isEmpty && failedProviders.isEmpty && !completedProviders.isEmpty
  }

  /// Processes a state transition of `store.agentCliUpdates`. Also exposed for deterministic unit tests.
  public func handleUpdatesChange(_ updates: [ProviderKind: AgentCliUpdateState]) {
    let runningNow = Set(updates.compactMap { $0.value == .running ? $0.key : nil })
    let finishedNow = previouslyRunning.subtracting(runningNow)
    previouslyRunning = runningNow
    guard !finishedNow.isEmpty else { return }
    let succeeded = ProviderKind.allCases.filter { provider in
      guard finishedNow.contains(provider), case .done(let update) = updates[provider] else { return false }
      return update.isNewVersion || store.agentClis[provider]?.hasUpdate == false
    }
    if !isOpen, activeProviders.isEmpty, failedProviders.isEmpty, !succeeded.isEmpty {
      completedProviders = succeeded
      hideCompletionTask?.cancel()
      let hold = completionHold
      hideCompletionTask = Task { [weak self] in
        try? await Task.sleep(for: hold)
        guard let self, !Task.isCancelled else { return }
        if !self.isOpen { self.completedProviders = [] }
      }
    }
  }
}
