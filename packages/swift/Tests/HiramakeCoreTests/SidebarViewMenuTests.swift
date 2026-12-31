import CoreGraphics
import Foundation
import Testing

@testable import HiramakeCore

private func makeRepos(count: Int) -> [SidebarState.Repository] {
  (0..<count).map { index in
    SidebarState.Repository(
      cwd: "/code/repo-\(index)", name: "repo-\(index)", disambiguator: nil, icon: nil,
      collapsed: false, creating: false, runningCount: 0, approvalCount: 0, unreadCount: 0, failedCount: 0,
      worktrees: [])
  }
}

@MainActor
@Test func menuAreaCoversTallRepositorySubmenuWithoutClipping() {
  let screen = CGRect(x: 0, y: 0, width: 1440, height: 900)
  let button = CGRect(x: 210, y: 740, width: 28, height: 28)
  let picking = SidebarViewMenuPicking(
    options: SidebarViewOptions(),
    repositories: makeRepos(count: 25),
    language: .ja,
    button: button,
    screen: screen)

  let layout = picking.layout
  let repoSub = try! #require(layout.submenuRect(for: .filterRepository))
  // Every submenu rect must lie strictly inside `area` and inside screen margins.
  #expect(layout.area.contains(layout.primary))
  for row in SidebarViewMenuRow.allCases where row.hasSubmenu {
    let sub = try! #require(layout.submenuRect(for: row))
    #expect(layout.area.contains(sub))
    #expect(sub.minY >= screen.minY + SidebarViewMenuLayout.margin)
    #expect(sub.maxY <= screen.maxY - SidebarViewMenuLayout.margin)
  }
  // 25 repos (762 pt) fits inside 900 - 24 = 876 pt and must not be truncated by primary height.
  #expect(repoSub.height == SidebarViewMenuLayout.contentHeight(of: picking.entries(of: .filterRepository)))
}

@MainActor
@Test func keyboardSkipsDisabledRowsAndNavigatesSubmenuEntries() {
  let screen = CGRect(x: 0, y: 0, width: 1440, height: 900)
  let button = CGRect(x: 210, y: 840, width: 28, height: 28)
  // In `.repository` grouping, `.filterArchived` is disabled.
  let picking = SidebarViewMenuPicking(
    options: SidebarViewOptions(groupBy: .repository),
    repositories: makeRepos(count: 2),
    language: .en,
    button: button,
    screen: screen)

  #expect(!picking.isRowEnabled(.filterArchived))

  // Stepping down through all enabled rows wraps around without landing on disabled rows.
  var visited: [SidebarViewMenuRow] = []
  for _ in 0..<7 {
    picking.move(by: 1)
    if let row = picking.highlightedRow { visited.append(row) }
  }
  #expect(visited == [.groupBy, .sortBy, .display, .filterStatus, .filterRepository, .filterProvider, .groupBy])

  // Enter `.groupBy` submenu, move down to `.status`, activate it.
  picking.enter()
  #expect(picking.openSubmenu == .groupBy)
  #expect(picking.highlightedSubIndex == 0) // `.repository` is picked
  picking.move(by: 1)
  #expect(picking.highlightedSubIndex == 1)
  #expect(picking.activateHighlighted() == .setGroupBy(.status))

  // Moving to `.sortBy` skips headers and dividers when stepping through submenu entries.
  picking.leave()
  #expect(picking.highlightedSubIndex == nil)
  picking.move(by: 1) // `.sortBy`
  picking.enter()
  let sortEntries = picking.entries(of: .sortBy)
  #expect(picking.highlightedSubIndex == 1) // index 0 is header
  picking.move(by: 1)
  #expect(sortEntries[picking.highlightedSubIndex!].isSelectable)
  picking.move(by: 1)
  // Must have jumped over divider + second header onto the first group-sort choice.
  #expect(picking.activateHighlighted() == .setGroupSort(.added))
}

@MainActor
@Test func diagonalPointerAimKeepsOpenSubmenuWhenCrossingLowerRows() {
  let screen = CGRect(x: 0, y: 0, width: 1440, height: 900)
  let button = CGRect(x: 210, y: 840, width: 28, height: 28)
  let picking = SidebarViewMenuPicking(
    options: SidebarViewOptions(groupBy: .status),
    repositories: makeRepos(count: 8),
    language: .en,
    button: button,
    screen: screen)

  let layout = picking.layout
  let repoRow = layout.primaryRowRect(.filterRepository)
  let sub = try! #require(layout.submenuRect(for: .filterRepository))
  let archivedRow = layout.primaryRowRect(.filterArchived)

  // Hover on filterRepository at left side -> opens its submenu.
  picking.pointer(at: CGPoint(x: repoRow.minX + 30, y: repoRow.midY), time: 1.0)
  #expect(picking.openSubmenu == .filterRepository)

  // Move diagonally downward-right across `.filterArchived` toward the lower part of the submenu within restingTime.
  let diagonalPoint = CGPoint(x: archivedRow.maxX - 10, y: min(archivedRow.midY, sub.maxY - 5))
  picking.pointer(at: diagonalPoint, time: 1.02)
  #expect(picking.openSubmenu == .filterRepository)
  #expect(picking.isWaiting)

  // Resting past restingTime switches to `.filterArchived` and closes the submenu.
  picking.pointer(at: diagonalPoint, time: 1.2)
  #expect(picking.openSubmenu == nil)
  #expect(picking.highlightedRow == .filterArchived)
}
