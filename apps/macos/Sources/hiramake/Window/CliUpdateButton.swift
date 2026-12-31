import HiramakeCore
import HiramakeMac
import SwiftUI

/// Compact glass pill beside the sidebar button when one or more agent CLIs can be updated.
/// Shows the logos of the updatable CLIs and opens an `InstantPopover` to inspect versions and trigger updates.
struct CliUpdateButton: View {
  @Bindable var model: CliUpdateToolbarModel
  let preferences: Preferences
  @State private var isHovered = false

  var body: some View {
    let language = preferences.language
    let providers = model.visibleProviders
    Button {
      model.isOpen.toggle()
    } label: {
      HStack(spacing: 6) {
        LogoStack(providers: providers)
        statusIcon
      }
      .padding(.horizontal, 10)
      .frame(height: 36)
      .fixedSize()
      .background { if isHovered || model.isOpen { Capsule().fill(.quaternary.opacity(0.6)) } }
      .contentShape(.capsule)
    }
    .buttonStyle(.plain)
    .clipShape(.capsule)
    .glassEffect(glassStyle, in: .capsule)
    .onHover { isHovered = $0 }
    .help(tooltip(in: language))
    .accessibilityLabel(tooltip(in: language))
    .instantPopover(isPresented: $model.isOpen, edge: .minY) {
      CliUpdatePopover(model: model, language: language)
    }
    .environment(preferences)
  }

  @ViewBuilder
  private var statusIcon: some View {
    if model.isRunning {
      LoadingIcon(size: 13)
    } else if model.isShowingCompletion {
      PageIcon.check.image(size: 13).foregroundStyle(Flexoki.gr)
    } else if !model.failedProviders.isEmpty {
      PageIcon.alertTriangle.image(size: 13).foregroundStyle(Flexoki.re)
    } else {
      PageIcon.arrowUp.image(size: 13).foregroundStyle(Flexoki.cy)
    }
  }

  private var glassStyle: Glass {
    if model.isShowingCompletion { return .regular.tint(Flexoki.grBg).interactive() }
    if !model.isRunning, !model.failedProviders.isEmpty { return .regular.tint(Flexoki.reBg).interactive() }
    return .regular.interactive()
  }

  private func tooltip(in language: AppLanguage) -> String {
    let s = language.strings.agentCli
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

private struct CliUpdatePopover: View {
  let model: CliUpdateToolbarModel
  let language: AppLanguage

  var body: some View {
    let s = language.strings.agentCli
    let updatableCount = model.store.updatableAgentClis.count
    VStack(alignment: .leading, spacing: 12) {
      Text(s.updatesTitle)
        .font(.system(size: 13, weight: .medium))
        .accessibilityAddTraits(.isHeader)

      VStack(alignment: .leading, spacing: 10) {
        ForEach(model.visibleProviders, id: \.self) { provider in
          CliUpdateRow(store: model.store, provider: provider, language: language)
        }
      }

      Rectangle().fill(Flexoki.ui).frame(height: 1)

      HStack(alignment: .center, spacing: 10) {
        Text(s.runningThreadsNote)
          .font(.system(size: 11))
          .foregroundStyle(Flexoki.tx2)
          .fixedSize(horizontal: false, vertical: true)
        if updatableCount > 1, !model.isRunning {
          Spacer(minLength: 0)
          PopoverActionButton(title: s.updateAll, isPrimary: false) {
            Task { await model.store.updateAllAgentClis() }
          }
        }
      }
    }
    .foregroundStyle(Flexoki.tx)
    .padding(16)
    .frame(width: 296, alignment: .leading)
    .popoverGround()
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
      HStack(spacing: 4) {
        Text(from).foregroundStyle(Flexoki.tx2)
        Text("→").foregroundStyle(Flexoki.tx3)
        Text(current).foregroundStyle(Flexoki.grTx)
      }
      .font(.system(size: 11))
      .monospacedDigit()
    } else if let current = cli?.version, let next = cli?.availableUpdate {
      HStack(spacing: 4) {
        Text(current).foregroundStyle(Flexoki.tx2)
        Text("→").foregroundStyle(Flexoki.tx3)
        Text(next).foregroundStyle(Flexoki.cy)
      }
      .font(.system(size: 11))
      .monospacedDigit()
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
