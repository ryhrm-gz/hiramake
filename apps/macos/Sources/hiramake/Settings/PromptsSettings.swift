import HiramakeCore
import SwiftUI

/// The prompts, each of which opens on a page of its own (`PromptPage`).
struct PromptsSettings: View {
  @Environment(Preferences.self) private var preferences

  var body: some View {
    let s = preferences.language.strings.prompts
    Section(s.gitSection) {
      ForEach(Prompt.gitActions) { PromptRow(prompt: $0, description: nil) }
    }
    Section {
      PromptRow(prompt: .threadTitle, description: s.threadTitleDescription)
      PromptRow(prompt: .branchName, description: s.branchNameDescription)
    } header: {
      Text(s.generatedSection)
    } footer: {
      Text(s.listDescription).font(.subheadline).foregroundStyle(Flexoki.tx2)
    }
  }
}

private struct PromptRow: View {
  @Environment(SettingsNavigation.self) private var navigation
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let prompt: Prompt
  let description: String?

  var body: some View {
    let language = preferences.language
    let setting = store.prompt(prompt)
    Button {
      navigation.show(prompt)
    } label: {
      SettingRow(prompt.title(in: language), description) {
        HStack(spacing: 8) {
          Text(setting.effectiveChoice(in: language).label(in: language))
            .foregroundStyle(setting.choice == nil ? Flexoki.tx2 : Flexoki.tx)
          PageIcon.chevronRight.image(size: 12).foregroundStyle(Flexoki.tx2)
        }
      }
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
  }
}

extension PromptChoice {
  func label(in language: AppLanguage) -> String {
    switch self {
    case .builtIn(let picked): picked.name
    case .custom: language.strings.prompts.custom
    }
  }
}
