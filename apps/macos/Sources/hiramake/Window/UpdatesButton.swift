import HiramakeCore
import HiramakeMac
import SwiftUI

/// Compact glass pill beside the sidebar button when the app or one or more agent CLIs can be updated.
/// Shows what can be updated, and opens an `InstantPopover` to inspect versions and trigger updates.
struct UpdatesButton: View {
  @Bindable var pill: UpdatesPill
  let preferences: Preferences
  @State private var isHovered = false

  var body: some View {
    let language = preferences.language
    Button {
      pill.isOpen.toggle()
    } label: {
      HStack(spacing: 6) {
        if pill.app.isVisible { AppIcon(size: 18) }
        if !pill.clis.visibleProviders.isEmpty { LogoStack(providers: pill.clis.visibleProviders) }
        statusIcon
      }
      .padding(.horizontal, 10)
      .frame(height: 36)
      .fixedSize()
      .background { if isHovered || pill.isOpen { Capsule().fill(.quaternary.opacity(0.6)) } }
      .contentShape(.capsule)
    }
    .buttonStyle(.plain)
    .clipShape(.capsule)
    .glassEffect(glassStyle, in: .capsule)
    .onHover { isHovered = $0 }
    .help(tooltip(in: language))
    .accessibilityLabel(tooltip(in: language))
    .instantPopover(isPresented: $pill.isOpen, edge: .minY) {
      UpdatesPopover(pill: pill, language: language)
    }
    .environment(preferences)
  }

  @ViewBuilder
  private var statusIcon: some View {
    switch pill.status {
    case .running:
      LoadingIcon(size: 13)
    case .waiting(let threads):
      HStack(spacing: 4) {
        PageIcon.clockPause.image(size: 14)
        if threads > 0 { Text("\(threads)").font(.system(size: 12, weight: .medium)).monospacedDigit() }
      }
      .foregroundStyle(Flexoki.tx2)
    case .done:
      PageIcon.check.image(size: 13).foregroundStyle(Flexoki.gr)
    case .failed:
      PageIcon.alertTriangle.image(size: 13).foregroundStyle(Flexoki.re)
    case .available:
      PageIcon.arrowUp.image(size: 13).foregroundStyle(Flexoki.cy)
    }
  }

  private var glassStyle: Glass {
    switch pill.status {
    case .done: .regular.tint(Flexoki.grBg).interactive()
    case .failed: .regular.tint(Flexoki.reBg).interactive()
    case .available, .running, .waiting: .regular.interactive()
    }
  }

  /// Of all that the pill shows, as its icon may tell of either.
  private func tooltip(in language: AppLanguage) -> String {
    let app = appTooltip(in: language.strings.appUpdate)
    if let app, pill.clis.visibleProviders.isEmpty { return app }
    return [app, cliTooltip(in: language.strings.agentCli)].compactMap(\.self).joined(separator: "\n")
  }

  private func appTooltip(in s: Strings.AppUpdate) -> String? {
    let version = pill.app.release?.version ?? ""
    return switch pill.app.phase {
    case .idle: nil
    case .checking: s.checking
    case .downloading: s.downloading(version: version)
    case .latest: s.latest
    case .ready: s.buttonReady(version: version)
    case .waiting:
      switch pill.app.obstacle {
      case .threads: s.buttonWaiting
      case .draft: s.waitingForDraft
      case .nothing: s.waitingSoon
      }
    case .restarting: s.restarting
    case .failed: s.buttonFailed
    case .updated: s.buttonUpdated(version: version)
    }
  }

  private func cliTooltip(in s: Strings.AgentCli) -> String {
    let model = pill.clis
    if model.isRunning { return s.updateButtonRunning }
    if model.isShowingCompletion { return s.updated }
    if !model.failedProviders.isEmpty { return s.updateButtonFailed }
    let updatable = model.store.updatableAgentClis
    if updatable.count == 1, let cli = updatable.first, let next = cli.availableUpdate {
      return s.updateButtonHelpSingle(provider: cli.provider.label, version: next)
    }
    if updatable.count > 1 {
      return s.updateButtonHelpMultiple(count: updatable.count)
    }
    return s.updatesTitle
  }
}

private struct AppIcon: View {
  let size: CGFloat

  var body: some View {
    Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: size, height: size).accessibilityHidden(true)
  }
}

private struct LogoStack: View {
  let providers: [ProviderKind]

  var body: some View {
    HStack(spacing: -4) {
      ForEach(Array(providers.enumerated()), id: \.element) { index, provider in
        ProviderLogo(provider: provider, size: 15)
          .padding(1)
          .background {
            if index > 0 { Circle().fill(Flexoki.side) }
          }
      }
    }
  }
}

private struct UpdatesPopover: View {
  let pill: UpdatesPill
  let language: AppLanguage

  var body: some View {
    let s = language.strings
    let hasApp = pill.app.isVisible
    VStack(alignment: .leading, spacing: 12) {
      Text(hasApp ? s.appUpdate.title : s.agentCli.updatesTitle)
        .font(.system(size: 13, weight: .medium))
        .accessibilityAddTraits(.isHeader)
      if hasApp { AppUpdateSection(model: pill.app, language: language) }
      if !pill.clis.visibleProviders.isEmpty {
        if hasApp { Divide() }
        CliUpdateSection(
          model: pill.clis, note: hasApp ? s.appUpdate.cliNote : s.agentCli.runningThreadsNote, language: language)
      }
    }
    .foregroundStyle(Flexoki.tx)
    .padding(16)
    .frame(width: 296, alignment: .leading)
    .popoverGround()
  }
}

private struct Divide: View {
  var body: some View { Rectangle().fill(Flexoki.ui).frame(height: 1) }
}

/// The app itself: its versions, what is new, and the restart that it takes.
private struct AppUpdateSection: View {
  let model: AppUpdateModel
  let language: AppLanguage

  var body: some View {
    let s = language.strings.appUpdate
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 10) {
        AppIcon(size: 22)
        VStack(alignment: .leading, spacing: 2) {
          Text("hiramake").font(.system(size: 12.5, weight: .medium))
          AppVersionLine(model: model, strings: s)
        }
        Spacer(minLength: 4)
        AppUpdateState(model: model, strings: s)
      }
      if model.phase == .ready || model.phase == .updated { ReleaseNotes(notes: model.release?.notes ?? []) }
      if let note = note(in: s) {
        Text(note)
          .font(.system(size: 11))
          .foregroundStyle(model.hasFailed ? Flexoki.reTx : Flexoki.tx2)
          .fixedSize(horizontal: false, vertical: true)
          .textSelection(.enabled)
      }
      if model.phase == .ready || model.phase == .waiting || model.hasFailed {
        AppUpdateActions(model: model, language: language)
      }
    }
  }

  /// What the user should know before they press a button.
  private func note(in s: Strings.AppUpdate) -> String? {
    switch model.phase {
    case .ready:
      let threads = model.runningThreads ?? 0
      let notes = [threads > 0 ? s.runningThreads(count: threads) : nil, model.hasDrafts() ? s.draftIsLost : nil]
        .compactMap(\.self)
      return notes.isEmpty ? nil : notes.joined(separator: "\n")
    case .waiting:
      return switch model.obstacle {
      case .threads(let count): s.waitingForThreads(count: count)
      case .draft: s.waitingForDraft
      case .nothing: s.waitingSoon
      }
    case .restarting: return s.restarting
    case .failed(let reason): return reason
    default: return nil
    }
  }
}

private struct AppVersionLine: View {
  let model: AppUpdateModel
  let strings: Strings.AppUpdate

  var body: some View {
    Group {
      switch model.phase {
      case .ready, .waiting, .restarting, .updated:
        VersionChange(from: model.from, to: model.release?.version ?? "", isDone: model.phase == .updated)
      case .downloading:
        Text(strings.downloading(version: model.release?.version ?? ""))
      case .checking:
        Text(strings.checking)
      case .latest:
        Text("\(model.from) · \(strings.latest)")
      case .idle, .failed:
        Text(model.from)
      }
    }
    .font(.system(size: 11))
    .monospacedDigit()
    .foregroundStyle(Flexoki.tx2)
  }
}

/// At the end of the app's row.
private struct AppUpdateState: View {
  let model: AppUpdateModel
  let strings: Strings.AppUpdate
  @Environment(\.openURL) private var openURL

  var body: some View {
    if model.isBusy {
      LoadingIcon(size: 12)
    } else if let page = model.release?.page, [.ready, .waiting, .updated].contains(model.phase) {
      Button(strings.changes) { openURL(page) }
        .buttonStyle(.plain)
        .font(.system(size: 11.5))
        .foregroundStyle(Flexoki.cy)
        .pointerStyle(.link)
    }
  }
}

private struct ReleaseNotes: View {
  let notes: [String]
  /// The rest is on the release's page.
  private static let most = 3

  var body: some View {
    if !notes.isEmpty {
      VStack(alignment: .leading, spacing: 4) {
        ForEach(Array(notes.prefix(Self.most).enumerated()), id: \.offset) { _, note in
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text("·").foregroundStyle(Flexoki.tx3).accessibilityHidden(true)
            Text(note).fixedSize(horizontal: false, vertical: true)
          }
        }
      }
      .font(.system(size: 11.5))
    }
  }
}

private struct AppUpdateActions: View {
  let model: AppUpdateModel
  let language: AppLanguage

  var body: some View {
    let s = language.strings
    let hasThreads = (model.runningThreads ?? 0) > 0
    HStack(spacing: 6) {
      switch model.phase {
      case .ready where hasThreads:
        PopoverActionButton(title: s.appUpdate.restartWhenDone, isPrimary: true) { model.restartWhenIdle() }
        PopoverActionButton(title: s.appUpdate.restartNow, isPrimary: false) { Task { await model.restartNow() } }
      case .ready:
        PopoverActionButton(title: s.alerts.restart, isPrimary: true) { Task { await model.restartNow() } }
      case .waiting:
        PopoverActionButton(title: s.appUpdate.stopWaiting, isPrimary: false) { model.stopWaiting() }
        PopoverActionButton(title: s.appUpdate.restartNow, isPrimary: false) { Task { await model.restartNow() } }
      case .failed:
        PopoverActionButton(title: s.agentCli.retry, isPrimary: false) {
          NSApp.sendAction(#selector(AppDelegate.checkForUpdates), to: nil, from: nil)
        }
      default:
        EmptyView()
      }
    }
  }
}

private struct CliUpdateSection: View {
  let model: CliUpdateToolbarModel
  let note: String
  let language: AppLanguage

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      ForEach(model.visibleProviders, id: \.self) { provider in
        CliUpdateRow(store: model.store, provider: provider, language: language)
      }
    }

    Divide()

    HStack(alignment: .center, spacing: 10) {
      Text(note)
        .font(.system(size: 11))
        .foregroundStyle(Flexoki.tx2)
        .fixedSize(horizontal: false, vertical: true)
      if model.store.updatableAgentClis.count > 1, !model.isRunning {
        Spacer(minLength: 0)
        PopoverActionButton(title: language.strings.agentCli.updateAll, isPrimary: false) {
          Task { await model.store.updateAllAgentClis() }
        }
      }
    }
  }
}

private struct VersionChange: View {
  let from: String
  let to: String
  let isDone: Bool

  var body: some View {
    HStack(spacing: 4) {
      Text(from).foregroundStyle(Flexoki.tx2)
      Text("→").foregroundStyle(Flexoki.tx3)
      Text(to).foregroundStyle(isDone ? Flexoki.grTx : Flexoki.cy)
    }
    .font(.system(size: 11))
    .monospacedDigit()
  }
}

private struct CliUpdateRow: View {
  let store: SettingsStore
  let provider: ProviderKind
  let language: AppLanguage

  var body: some View {
    let s = language.strings
    let cli = store.agentClis[provider]
    let update = store.agentCliUpdates[provider]
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 10) {
        ProviderLogo(provider: provider, size: 18)
        VStack(alignment: .leading, spacing: 2) {
          Text(provider.label)
            .font(.system(size: 12.5, weight: .medium))
            .lineLimit(1)
          versionLine(cli: cli, update: update)
        }
        Spacer(minLength: 4)
        trailingControl(cli: cli, update: update, strings: s)
      }
      if case .failed(let error) = update {
        Text(error)
          .font(.system(size: 11))
          .foregroundStyle(Flexoki.reTx)
          .fixedSize(horizontal: false, vertical: true)
          .textSelection(.enabled)
      }
    }
  }

  @ViewBuilder
  private func versionLine(cli: AgentCli?, update: AgentCliUpdateState?) -> some View {
    if case .done(let result) = update, result.isNewVersion, let from = result.from, let current = result.cli.version {
      VersionChange(from: from, to: current, isDone: true)
    } else if let current = cli?.version, let next = cli?.availableUpdate {
      VersionChange(from: current, to: next, isDone: false)
    } else if let current = cli?.version {
      Text(current)
        .font(.system(size: 11))
        .monospacedDigit()
        .foregroundStyle(Flexoki.tx2)
    }
  }

  @ViewBuilder
  private func trailingControl(cli: AgentCli?, update: AgentCliUpdateState?, strings s: Strings) -> some View {
    switch update {
    case .running:
      HStack(spacing: 5) {
        LoadingIcon(size: 12)
        Text(s.settings.agentsUpdating)
          .font(.system(size: 11.5))
          .foregroundStyle(Flexoki.tx2)
      }
    case .done where cli?.hasUpdate != true:
      HStack(spacing: 4) {
        PageIcon.check.image(size: 12)
        Text(s.agentCli.updatedShort).font(.system(size: 11.5, weight: .medium))
      }
      .foregroundStyle(Flexoki.gr)
    case .failed:
      PopoverActionButton(title: s.agentCli.retry, isPrimary: false) {
        Task { await store.updateAgentCli(of: provider) }
      }
      .accessibilityLabel(s.settings.agentsUpdateCliLabel(provider: provider.label))
    default:
      if cli?.hasUpdate == true {
        PopoverActionButton(title: s.settings.agentsUpdate, isPrimary: true) {
          Task { await store.updateAgentCli(of: provider) }
        }
        .accessibilityLabel(s.settings.agentsUpdateCliLabel(provider: provider.label))
      }
    }
  }
}

private struct PopoverActionButton: View {
  let title: String
  let isPrimary: Bool
  let action: () -> Void
  @State private var isHovered = false

  var body: some View {
    Button(action: action) {
      Text(title)
        .font(.system(size: 11.5, weight: .medium))
        .foregroundStyle(isPrimary ? Flexoki.bg : Flexoki.tx)
        .padding(.horizontal, 10)
        .frame(height: 26)
        .background(backgroundColor, in: .rect(cornerRadius: 7))
        .overlay {
          if !isPrimary { RoundedRectangle(cornerRadius: 7).strokeBorder(Flexoki.ui2) }
        }
        .contentShape(.rect)
        .opacity(isPrimary && isHovered ? 0.85 : 1)
    }
    .buttonStyle(.plain)
    .fixedSize()
    .onHover { isHovered = $0 }
  }

  private var backgroundColor: Color {
    if isPrimary { return Flexoki.tx }
    return isHovered ? Flexoki.ui2 : Flexoki.ui
  }
}
