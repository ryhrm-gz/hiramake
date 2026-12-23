import HiramakeCore
import SwiftUI

struct SettingsSidebar: View {
  @Environment(SettingsNavigation.self) private var navigation
  let search: String

  var body: some View {
    let groups = SettingsCategory.groups(matching: search)
    let picked = Binding<SettingsCategory?>(
      get: { navigation.category },
      set: { if let category = $0 { navigation.show(category) } })
    List(selection: picked) {
      ForEach(groups, id: \.self) { group in
        Section {
          ForEach(group) { CategoryRow(category: $0, isPicked: $0 == navigation.category) }
        }
      }
    }
    .scrollContentBackground(.hidden)
    .padding(.top, 8)
    .background(Flexoki.side)
    .overlay {
      if groups.isEmpty { Text("一致する設定がありません").foregroundStyle(Flexoki.tx2) }
    }
  }
}

private struct CategoryRow: View {
  let category: SettingsCategory
  let isPicked: Bool

  var body: some View {
    // A `Label` in a sidebar has its own, narrower gap.
    HStack(spacing: 10) {
      Image(systemName: category.symbol)
        .font(.system(size: 12, weight: .medium))
        .foregroundStyle(Flexoki.bg)
        .frame(width: 22, height: 22)
        .background(category.color, in: .rect(cornerRadius: 6))
        .accessibilityHidden(true)
      Text(category.title).font(.system(size: 13)).foregroundStyle(Flexoki.tx)
    }
    .padding(.vertical, 3)
    .padding(.leading, 2)
    .listRowBackground(
      // The sidebar's color covers the system's own mark of the picked row.
      RoundedRectangle(cornerRadius: 8).fill(isPicked ? Flexoki.side3 : .clear).padding(.horizontal, 10).padding(.vertical, 1)
        .background(Flexoki.side))
  }
}

extension SettingsCategory {
  fileprivate var symbol: String {
    switch self {
    case .general: "gearshape.fill"
    case .notifications: "bell.fill"
    case .agents: "sparkles"
    case .git: "arrow.triangle.branch"
    case .worktree: "square.stack.3d.up.fill"
    case .projects: "folder.fill"
    }
  }

  fileprivate var color: Color {
    switch self {
    case .general: Flexoki.tx2
    case .notifications: Flexoki.re
    case .agents: Flexoki.pu
    case .git: Flexoki.or
    case .worktree: Flexoki.gr
    case .projects: Flexoki.bl
    }
  }
}
