import HiramakeCore
import SwiftUI

struct SettingsSidebar: View {
  @Environment(SettingsNavigation.self) private var navigation
  @Environment(Preferences.self) private var preferences
  let search: String

  var body: some View {
    let language = preferences.language
    let groups = SettingsCategory.groups(matching: search, in: language)
    let picked = Binding<SettingsCategory?>(
      get: { navigation.category },
      set: { if let category = $0 { navigation.show(category) } })
    List(selection: picked) {
      ForEach(groups, id: \.self) { group in
        Section {
          ForEach(group) { category in
            let isPicked = category == navigation.category
            CategoryRow(category: category, isPicked: isPicked, language: language)
              // The list does not tell of a press on the row that is picked, which leads back from a prompt.
              .simultaneousGesture(
                TapGesture().onEnded { navigation.show(category) }, including: isPicked ? .all : .subviews)
          }
        }
      }
    }
    .scrollContentBackground(.hidden)
    .padding(.top, 8)
    .background(Flexoki.side)
    .overlay {
      if groups.isEmpty { Text(language.strings.settings.noMatchingSettings).foregroundStyle(Flexoki.tx2) }
    }
  }
}

private struct CategoryRow: View {
  let category: SettingsCategory
  let isPicked: Bool
  let language: AppLanguage

  var body: some View {
    // A `Label` in a sidebar has its own, narrower gap.
    HStack(spacing: 10) {
      category.icon.image(size: 14)
        .foregroundStyle(Flexoki.bg)
        .frame(width: 22, height: 22)
        .background(category.color, in: .rect(cornerRadius: 6))
        .accessibilityHidden(true)
      Text(category.title(in: language)).font(.system(size: 13)).foregroundStyle(Flexoki.tx)
    }
    .padding(.vertical, 3)
    .padding(.leading, 2)
    .frame(maxWidth: .infinity, alignment: .leading)
    .contentShape(.rect)
    .listRowBackground(
      // The sidebar's color covers the system's own mark of the picked row.
      RoundedRectangle(cornerRadius: 8).fill(isPicked ? Flexoki.side3 : .clear).padding(.horizontal, 10).padding(.vertical, 1)
        .background(Flexoki.side))
  }
}

extension SettingsCategory {
  fileprivate var icon: PageIcon {
    switch self {
    case .general: .settings
    case .notifications: .bell
    case .shortcuts: .keyboard
    case .agents: .sparkles
    case .prompts: .message
    case .mcp: .squareArrowRight
    case .devices: .phone
    case .git: .gitBranch
    case .worktree: .stack
    case .repositories: .folder
    }
  }

  fileprivate var color: Color {
    switch self {
    case .general: Flexoki.tx2
    case .notifications: Flexoki.re
    case .shortcuts: Flexoki.cy
    case .agents: Flexoki.pu
    case .prompts: Flexoki.ye
    case .mcp: Flexoki.ma
    case .devices: Flexoki.bl
    case .git: Flexoki.or
    case .worktree: Flexoki.gr
    case .repositories: Flexoki.bl
    }
  }
}
