import HiramakeCore
import SwiftUI

/// The step the user is at. The next one comes in as the strip folds.
struct OnboardingSteps: View {
  let actions: OnboardingActions
  @Environment(Onboarding.self) private var onboarding
  @State private var isThere = false

  var body: some View {
    ZStack {
      if isThere {
        switch onboarding.step {
        case .appearance: AppearanceStep().transition(.step(after: 0))
        case .agents: AgentsStep(askForNotifications: actions.askForNotifications).transition(.step(after: 0.32))
        case .repository: RepositoryStep(actions: actions).transition(.step(after: 0.32))
        case .done: EmptyView()
        }
      }
    }
    .animation(.default, value: onboarding.step)
    .task {
      // The strip comes first.
      if !PaperStage.isStill { try? await Task.sleep(for: .seconds(0.65)) }
      withAnimation { isThere = true }
    }
  }
}

extension AnyTransition {
  @MainActor fileprivate static func step(after delay: Double) -> AnyTransition {
    if PaperStage.isStill { return .identity }
    return .asymmetric(
      insertion: .opacity.combined(with: .offset(y: 12)).animation(.unfolding(0.6).delay(delay)),
      removal: .opacity.animation(.linear(duration: 0.18)))
  }
}

private struct AppearanceStep: View {
  @Environment(Onboarding.self) private var onboarding
  @Environment(Preferences.self) private var preferences

  var body: some View {
    @Bindable var preferences = preferences
    let s = preferences.language.strings.onboarding
    StepPage(title: s.welcomeTitle) {
      VStack(alignment: .leading, spacing: 20) {
        VStack(alignment: .leading, spacing: 8) {
          Text(s.appearance).fontWeight(.semibold)
          // The pictures begin where the text does; what marks the picked one is around them.
          ThemePicker(theme: $preferences.theme).padding(.leading, -3)
        }
        HStack {
          Text(s.language).fontWeight(.semibold)
          Spacer()
          OptionPicker(s.language, selection: $preferences.language, options: AppLanguage.allCases, name: \.name)
        }
      }
    } footer: {
      NextButton { onboarding.leave(.appearance) }
    }
  }
}

private struct AgentsStep: View {
  let askForNotifications: () -> Void
  @Environment(Onboarding.self) private var onboarding
  @Environment(Preferences.self) private var preferences

  var body: some View {
    @Bindable var preferences = preferences
    let s = preferences.language.strings.onboarding
    StepPage(title: s.agentsTitle, description: s.agentsDescription) {
      VStack(alignment: .leading, spacing: 14) {
        VStack(spacing: 2) {
          ForEach(ProviderKind.allCases, id: \.self) { AgentRow(provider: $0) }
        }
        Divider().overlay(Flexoki.ui)
        SettingToggle(s.notify, s.notifyDescription, isOn: $preferences.isNotifying)
      }
    } footer: {
      NextButton {
        if preferences.isNotifying { askForNotifications() }
        onboarding.leave(.agents)
      }
    }
  }
}

/// Whether an agent can be used, which the server finds out while the user is at the step before.
private struct AgentRow: View {
  let provider: ProviderKind
  @Environment(SettingsStore.self) private var store

  var body: some View {
    let error = store.catalogs[provider]?.error
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 10) {
        ProviderLogo(provider: provider, size: 20)
        Text(provider.label).fontWeight(.medium)
        Spacer()
        AgentStatus(provider: provider)
      }
      .frame(height: 36)
      if let error {
        Text(error)
          .font(.caption)
          .foregroundStyle(Flexoki.tx2)
          .lineLimit(2)
          .help(error)
          .padding(.leading, 30)
          .padding(.bottom, 4)
      }
    }
    .accessibilityElement(children: .combine)
  }
}

private struct AgentStatus: View {
  let provider: ProviderKind
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences

  var body: some View {
    let s = preferences.language.strings.onboarding
    HStack(spacing: 6) {
      switch store.catalogs[provider] {
      case let catalog? where catalog.error == nil:
        PageIcon.check.image(size: 14).foregroundStyle(Flexoki.gr)
        Text(s.agentAvailable)
      // Those that can't be used are looked for again when the user comes back from installing them.
      case _ where store.isLoadingModels || store.modelsError == nil && store.catalogs.isEmpty:
        LoadingIcon(size: 14)
        Text(s.agentChecking)
      case nil: Text(s.agentCheckFailed)
      case _?: Text(s.agentUnavailable)
      }
    }
    .font(.system(size: 12))
    .foregroundStyle(Flexoki.tx2)
  }
}

private struct RepositoryStep: View {
  let actions: OnboardingActions
  @Environment(Onboarding.self) private var onboarding
  @Environment(Preferences.self) private var preferences

  var body: some View {
    let s = preferences.language.strings
    StepPage(title: s.onboarding.repositoryTitle, description: s.onboarding.repositoryDescription) {
      VStack(spacing: 8) {
        RepositoryCard(
          s.repository.create, s.onboarding.createRepositoryDescription, icon: .folderPlus, action: actions.createRepository)
        RepositoryCard(
          s.repository.addExisting, s.onboarding.addRepositoryDescription, icon: .folder, action: actions.addRepository)
      }
      .disabled(!onboarding.canAddRepository)
    } footer: {
      Button(s.onboarding.later) { onboarding.leave(.repository) }.buttonStyle(TextButtonStyle(tone: .quiet))
    }
  }
}

private struct RepositoryCard: View {
  let title: String
  let description: String
  let icon: PageIcon
  let action: () -> Void

  init(_ title: String, _ description: String, icon: PageIcon, action: @escaping () -> Void) {
    self.title = title
    self.description = description
    self.icon = icon
    self.action = action
  }

  var body: some View {
    Button(action: action) {
      HStack(spacing: 12) {
        icon.image(size: 18)
        VStack(alignment: .leading, spacing: 2) {
          Text(title).fontWeight(.medium)
          Text(description).font(.system(size: 12)).foregroundStyle(Flexoki.tx2)
        }
        Spacer(minLength: 0)
      }
    }
    .buttonStyle(RepositoryCardStyle())
  }
}

private struct RepositoryCardStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View { Card(configuration: configuration) }

  private struct Card: View {
    let configuration: Configuration
    @Environment(\.isEnabled) private var isEnabled
    @State private var isHovered = false

    var body: some View {
      let isLit = isEnabled && (isHovered || configuration.isPressed)
      configuration.label
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .background(Flexoki.bg2, in: .rect(cornerRadius: 12))
        .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(isLit ? Flexoki.ui3 : Flexoki.ui) }
        .contentShape(.rect(cornerRadius: 12))
        .opacity(isEnabled ? 1 : 0.45)
        .onHover { isHovered = $0 }
    }
  }
}

private struct NextButton: View {
  @Environment(Preferences.self) private var preferences
  let action: () -> Void

  var body: some View {
    Button(preferences.language.strings.onboarding.next, action: action)
      .buttonStyle(TextButtonStyle(tone: .primary))
      .keyboardShortcut(.defaultAction)
  }
}

/// What all steps look like.
private struct StepPage<Content: View, Footer: View>: View {
  let title: String
  var description: String?
  @ViewBuilder let content: Content
  @ViewBuilder let footer: Footer

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(title).font(.system(size: 22, weight: .semibold)).accessibilityAddTraits(.isHeader)
      if let description { Text(description).foregroundStyle(Flexoki.tx2).padding(.top, 6) }
      content.padding(.top, 24)
      Spacer(minLength: 0)
      footer.frame(maxWidth: .infinity, alignment: .trailing)
    }
    .padding(.top, 60)
    .padding(.horizontal, 32)
    .padding(.bottom, 24)
  }
}
