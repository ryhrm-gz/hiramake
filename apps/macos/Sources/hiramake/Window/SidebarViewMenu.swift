import AppKit
import HiramakeCore
import SwiftUI

/// The cascading view-options & filter menu opened from the `≡` button in the sidebar footer.
@MainActor
final class SidebarViewMenu {
  let popup = MenuPopup()
  private var picking: SidebarViewMenuPicking?
  private var preferences: Preferences?
  private var repositories: [SidebarState.Repository] = []

  func toggle(
    preferences: Preferences,
    repositories: [SidebarState.Repository]
  ) {
    guard let place = popup.toggled() else { return }
    self.preferences = preferences
    self.repositories = repositories

    let picking = SidebarViewMenuPicking(
      options: preferences.sidebarOptions,
      repositories: repositories,
      language: preferences.language,
      button: place.button,
      screen: place.screen)
    self.picking = picking

    popup.open(
      SidebarViewMenuContent(
        picking: picking,
        onClickPrimary: { [weak self] row in self?.clickPrimary(row) },
        onPickSub: { [weak self] index, row in self?.pickSub(index, in: row) },
        onClearFilters: { [weak self] in self?.apply(.clearFilters) }
      ),
      area: picking.layout.area,
      onKey: { [weak self] in self?.takes($0) ?? false },
      onPointer: { point, hasMoved in
        guard hasMoved || picking.isWaiting else { return }
        picking.pointer(at: point, time: ProcessInfo.processInfo.systemUptime)
      })
  }

  func update(
    preferences: Preferences,
    repositories: [SidebarState.Repository]
  ) {
    self.preferences = preferences
    self.repositories = repositories
    guard popup.isOpen, let picking else { return }
    picking.update(
      options: preferences.sidebarOptions,
      repositories: repositories,
      language: preferences.language)
    popup.place(picking.layout.area)
  }

  private func clickPrimary(_ row: SidebarViewMenuRow) {
    guard popup.isOpen, let picking else { return }
    if let action = picking.clickPrimary(row) { apply(action) }
  }

  private func pickSub(_ index: Int, in row: SidebarViewMenuRow) {
    guard popup.isOpen, let picking else { return }
    if let action = picking.pickSubEntry(at: index, in: row) { apply(action) }
  }

  private func apply(_ action: SidebarViewMenuAction) {
    guard let preferences else { return }
    switch action {
    case .setGroupBy(let group):
      preferences.sidebarOptions.groupBy = group
    case .setThreadSort(let sort):
      preferences.sidebarOptions.threadSort = sort
    case .setGroupSort(let sort):
      preferences.sidebarOptions.groupSort = sort
    case .toggleDisplay(let field):
      preferences.sidebarOptions.toggle(field)
    case .toggleStatus(let status):
      preferences.sidebarOptions.toggle(status)
    case .toggleRepository(let cwd):
      preferences.sidebarOptions.toggleRepository(cwd)
    case .toggleProvider(let provider):
      preferences.sidebarOptions.toggle(provider)
    case .toggleArchived:
      preferences.sidebarOptions.showArchived.toggle()
    case .clearFilters:
      preferences.sidebarOptions.clearFilters()
    }
    syncPicking()
  }

  private func syncPicking() {
    guard popup.isOpen, let picking, let preferences else { return }
    picking.update(
      options: preferences.sidebarOptions,
      repositories: repositories,
      language: preferences.language)
    popup.place(picking.layout.area)
  }

  private func takes(_ event: NSEvent) -> Bool {
    guard let picking, let key = MenuKey(event) else { return false }
    switch key {
    case .close:
      popup.close()
    case .up:
      picking.move(by: -1)
    case .down:
      picking.move(by: 1)
    case .right:
      picking.enter()
    case .left:
      picking.leave()
    case .pick:
      if let action = picking.activateHighlighted() { apply(action) }
    }
    return true
  }
}

private struct SidebarViewMenuContent: View {
  let picking: SidebarViewMenuPicking
  let onClickPrimary: (SidebarViewMenuRow) -> Void
  let onPickSub: (Int, SidebarViewMenuRow) -> Void
  let onClearFilters: () -> Void

  var body: some View {
    let layout = picking.layout
    let origin = layout.area.insetBy(dx: -MenuPopup.margin, dy: -MenuPopup.margin).origin
    ZStack(alignment: .topLeading) {
      PrimaryCard(
        picking: picking,
        onClickPrimary: onClickPrimary,
        onClearFilters: onClearFilters
      )
      .frame(width: layout.primary.width, height: layout.primary.height, alignment: .top)
      .glassCard()
      .offset(x: layout.primary.minX - origin.x, y: layout.primary.minY - origin.y)

      if let subRow = picking.openSubmenu, let subFrame = layout.submenuRect(for: subRow) {
        SubmenuCard(
          picking: picking,
          row: subRow,
          onPickSub: { onPickSub($0, subRow) }
        )
        .frame(width: subFrame.width, height: subFrame.height, alignment: .top)
        .glassCard()
        .offset(x: subFrame.minX - origin.x, y: subFrame.minY - origin.y)
        .id(subRow)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .menuText()
  }
}

private struct PrimaryCard: View {
  let picking: SidebarViewMenuPicking
  let onClickPrimary: (SidebarViewMenuRow) -> Void
  let onClearFilters: () -> Void

  var body: some View {
    let lang = picking.language
    let s = lang.strings.sidebar
    let opts = picking.options
    let repoFilterCount = opts.effectiveFilterRepositories(in: picking.repositories).count
    let archivedEnabled = picking.isRowEnabled(.filterArchived)
    let hasFilters = opts.hasActiveFilters(in: picking.repositories)

    VStack(alignment: .leading, spacing: 0) {
      submenuRow(.groupBy, title: s.groupBy, note: opts.groupBy.label(in: lang))
      submenuRow(.sortBy, title: s.sortBy, note: opts.threadSort.label(in: lang))
      submenuRow(.display, title: s.display, note: nil)

      MenuDivider()
      HStack(spacing: 4) {
        Text(s.filterHeading)
          .font(.system(size: 11, weight: .medium))
          .foregroundStyle(Flexoki.tx2)
        Spacer(minLength: 4)
        if hasFilters {
          Button(action: onClearFilters) {
            Text(s.clearFilters)
              .font(.system(size: 11, weight: .medium))
              .foregroundStyle(Flexoki.cyTx)
          }
          .buttonStyle(.plain)
        }
      }
      .padding(.horizontal, ModelMenuLayout.padding + 10)
      .frame(height: SidebarViewMenuLayout.sectionHeight, alignment: .leading)

      submenuRow(
        .filterStatus, title: s.filterStatus,
        note: opts.filterStatuses.isEmpty ? nil : s.filterCount(count: "\(opts.filterStatuses.count)"))
      submenuRow(
        .filterRepository, title: s.filterRepository,
        note: repoFilterCount == 0 ? nil : s.filterCount(count: "\(repoFilterCount)"))
      submenuRow(
        .filterProvider, title: s.filterProvider,
        note: opts.filterProviders.isEmpty ? nil : s.filterCount(count: "\(opts.filterProviders.count)"))
      Button {
        onClickPrimary(.filterArchived)
      } label: {
        MenuRow(isHighlighted: picking.highlightedRow == .filterArchived && archivedEnabled) {
          Text(s.filterArchived).foregroundStyle(archivedEnabled ? Flexoki.tx : Flexoki.tx2)
          Spacer(minLength: 8)
          if opts.isArchivedFilterEffective { PageIcon.check.image(size: 14) }
        }
      }
      .buttonStyle(.plain)
      .disabled(!archivedEnabled)
    }
    .padding(.vertical, ModelMenuLayout.padding)
  }

  private func submenuRow(_ row: SidebarViewMenuRow, title: String, note: String?) -> some View {
    Button {
      onClickPrimary(row)
    } label: {
      MenuRow(isHighlighted: picking.highlightedRow == row || picking.openSubmenu == row) {
        Text(title)
        Spacer(minLength: 10)
        if let note {
          Text(note).font(.system(size: 12)).foregroundStyle(Flexoki.tx2).truncationMode(.tail)
        }
        PageIcon.chevronRight.image(size: 13).foregroundStyle(Flexoki.tx2)
      }
    }
    .buttonStyle(.plain)
  }
}

private struct SubmenuCard: View {
  let picking: SidebarViewMenuPicking
  let row: SidebarViewMenuRow
  let onPickSub: (Int) -> Void

  var body: some View {
    let entries = picking.entries(of: row)
    ScrollViewReader { list in
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(Array(entries.enumerated()), id: \.element.id) { index, entry in
            switch entry {
            case .header(_, let title):
              Text(title)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(Flexoki.tx2)
                .padding(.horizontal, ModelMenuLayout.padding + 10)
                .frame(height: SidebarViewMenuLayout.sectionHeight, alignment: .leading)
            case .divider:
              MenuDivider()
            case .empty(_, let label):
              MenuRow(isHighlighted: false) {
                Text(label).foregroundStyle(Flexoki.tx2)
                Spacer(minLength: 0)
              }
            case .choice(_, let label, let provider, let isPicked, _):
              Button {
                onPickSub(index)
              } label: {
                MenuRow(isHighlighted: picking.highlightedSubIndex == index) {
                  if let provider { ProviderLogo(provider: provider, size: 14) }
                  Text(label).truncationMode(.tail)
                  Spacer(minLength: 8)
                  if isPicked { PageIcon.check.image(size: 14) }
                }
              }
              .buttonStyle(.plain)
              .accessibilityAddTraits(isPicked ? .isSelected : [])
              .id(index)
            }
          }
        }
        .padding(.vertical, ModelMenuLayout.padding)
      }
      .scrollBounceBehavior(.basedOnSize)
      .scrollIndicators(.never)
      .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.y } action: { picking.subOffset = $1 }
      .onChange(of: picking.highlightedSubIndex) { _, index in if let index { list.scrollTo(index) } }
    }
  }
}
