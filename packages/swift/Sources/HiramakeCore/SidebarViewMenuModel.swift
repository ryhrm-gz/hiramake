import CoreGraphics
import Foundation
import Observation

/// A row in the primary card of the sidebar's view & filter menu.
public enum SidebarViewMenuRow: String, CaseIterable, Equatable, Hashable, Sendable {
  case groupBy, sortBy, display
  case filterStatus, filterRepository, filterProvider, filterArchived

  public var hasSubmenu: Bool {
    switch self {
    case .groupBy, .sortBy, .display, .filterStatus, .filterRepository, .filterProvider: true
    case .filterArchived: false
    }
  }
}

/// An action triggered by picking an item in a submenu of the sidebar's view & filter menu.
public enum SidebarViewMenuAction: Equatable, Sendable {
  case setGroupBy(SidebarGroupBy)
  case setThreadSort(SidebarThreadSort)
  case setGroupSort(SidebarGroupSort)
  case toggleDisplay(SidebarDisplayField)
  case toggleStatus(SidebarThreadStatus)
  case toggleRepository(String)
  case toggleProvider(ProviderKind)
  case toggleArchived
  case clearFilters
}

/// One element drawn inside a submenu card: a section heading, a divider, a selectable choice, or a disabled note.
public enum SidebarViewMenuSubEntry: Equatable, Identifiable, Sendable {
  case header(id: String, title: String)
  case divider(id: String)
  case choice(id: String, label: String, provider: ProviderKind?, isPicked: Bool, action: SidebarViewMenuAction)
  case empty(id: String, label: String)

  public var id: String {
    switch self {
    case .header(let id, _), .divider(let id), .choice(let id, _, _, _, _), .empty(let id, _): id
    }
  }

  public var height: CGFloat {
    switch self {
    case .header: SidebarViewMenuLayout.sectionHeight
    case .divider: ModelMenuLayout.dividerHeight
    case .choice, .empty: ModelMenuLayout.rowHeight
    }
  }

  public var isSelectable: Bool {
    if case .choice = self { return true }
    return false
  }

  public var isPicked: Bool {
    if case .choice(_, _, _, let picked, _) = self { return picked }
    return false
  }

  public var action: SidebarViewMenuAction? {
    if case .choice(_, _, _, _, let action) = self { return action }
    return nil
  }
}

/// Where the primary and submenu cards of the sidebar's view & filter menu sit on the screen (y going down).
public struct SidebarViewMenuLayout: Equatable, Sendable {
  public enum Target: Equatable, Sendable {
    case primary(SidebarViewMenuRow)
    /// Index among all entries in the open submenu (only for selectable `.choice` entries).
    case subEntry(Int)
    /// On a card, but not on an interactive row.
    case card
  }

  public static let primaryWidth: CGFloat = 232
  public static let subWidth: CGFloat = 204
  public static let sectionHeight: CGFloat = 22
  /// Small overlap between primary and submenu cards so the pointer crosses cleanly without leaving the panel.
  public static let overlap: CGFloat = 4
  public static let gap: CGFloat = 6
  public static let margin: CGFloat = 12

  public let screen: CGRect
  public let primary: CGRect
  public let submenuOriginX: CGFloat
  private let submenuHeights: [SidebarViewMenuRow: CGFloat]

  public init(button: CGRect, screen: CGRect, submenuHeights: [SidebarViewMenuRow: CGFloat]) {
    self.screen = screen
    self.submenuHeights = submenuHeights

    let h = Self.primaryHeight
    let w = Self.primaryWidth
    let rawX = button.maxX - w
    let x = min(max(rawX, screen.minX + Self.margin), screen.maxX - w - Self.margin)
    let rawY = button.minY - h - Self.gap
    let y = min(max(rawY, screen.minY + Self.margin), screen.maxY - h - Self.margin)
    self.primary = CGRect(x: x, y: y, width: w, height: h)

    let rightX = primary.maxX - Self.overlap
    let fitsRight = rightX + Self.subWidth <= screen.maxX - Self.margin
    self.submenuOriginX = fitsRight ? rightX : primary.minX - Self.subWidth + Self.overlap
  }

  /// Vertical offset of each primary row from the top of the primary card.
  public static func primaryRowOffsets() -> [(row: SidebarViewMenuRow, y: CGFloat)] {
    let pad = ModelMenuLayout.padding
    let rh = ModelMenuLayout.rowHeight
    let dh = ModelMenuLayout.dividerHeight
    let sh = sectionHeight
    var y = pad
    var result: [(SidebarViewMenuRow, CGFloat)] = []
    for row in [SidebarViewMenuRow.groupBy, .sortBy, .display] {
      result.append((row, y))
      y += rh
    }
    y += dh + sh
    for row in [SidebarViewMenuRow.filterStatus, .filterRepository, .filterProvider, .filterArchived] {
      result.append((row, y))
      y += rh
    }
    return result
  }

  public static var primaryHeight: CGFloat {
    let pad = ModelMenuLayout.padding
    let rh = ModelMenuLayout.rowHeight
    let dh = ModelMenuLayout.dividerHeight
    return pad * 2 + rh * 7 + dh + sectionHeight
  }

  public static func contentHeight(of entries: [SidebarViewMenuSubEntry]) -> CGFloat {
    ModelMenuLayout.padding * 2 + entries.reduce(0) { $0 + $1.height }
  }

  public func primaryRowRect(_ row: SidebarViewMenuRow) -> CGRect {
    let offset = Self.primaryRowOffsets().first(where: { $0.row == row })?.y ?? CGFloat(ModelMenuLayout.padding)
    return CGRect(x: primary.minX, y: primary.minY + offset, width: primary.width, height: ModelMenuLayout.rowHeight)
  }

  /// The submenu card rect for `row`, clamped to the visible screen so long lists scroll instead of clipping.
  public func submenuRect(for row: SidebarViewMenuRow) -> CGRect? {
    guard row.hasSubmenu else { return nil }
    let fullHeight = submenuHeights[row] ?? (ModelMenuLayout.padding * 2 + ModelMenuLayout.rowHeight)
    let maxHeight = max(ModelMenuLayout.rowHeight + ModelMenuLayout.padding * 2, screen.height - Self.margin * 2)
    let height = min(fullHeight, maxHeight)
    let rowRect = primaryRowRect(row)
    let rawY = rowRect.minY - ModelMenuLayout.padding
    let y = min(max(rawY, screen.minY + Self.margin), screen.maxY - Self.margin - height)
    return CGRect(x: submenuOriginX, y: y, width: Self.subWidth, height: height)
  }

  /// Bounding area covering the primary card and every possible submenu card, so no submenu is ever clipped.
  public var area: CGRect {
    SidebarViewMenuRow.allCases.reduce(primary) { current, row in
      guard let sub = submenuRect(for: row) else { return current }
      return current.union(sub)
    }
  }

  /// Hit-test `point` against the open submenu (accounting for scroll `subOffset`) and the primary card.
  public func target(
    at point: CGPoint,
    open: SidebarViewMenuRow?,
    entries: [SidebarViewMenuSubEntry],
    subOffset: CGFloat
  ) -> Target? {
    if let open, let sub = submenuRect(for: open), sub.contains(point) {
      var y = point.y - sub.minY - ModelMenuLayout.padding + subOffset
      for (index, entry) in entries.enumerated() {
        if y >= 0 && y < entry.height {
          return entry.isSelectable ? .subEntry(index) : .card
        }
        y -= entry.height
      }
      return .card
    }
    guard primary.contains(point) else { return nil }
    for (row, offset) in Self.primaryRowOffsets() {
      let rect = CGRect(x: primary.minX, y: primary.minY + offset, width: primary.width, height: ModelMenuLayout.rowHeight)
      if rect.contains(point) { return .primary(row) }
    }
    return .card
  }
}

/// Interactive state of the open sidebar view & filter menu: rows, submenu items, pointer aim tolerance, and keys.
@MainActor
@Observable
public final class SidebarViewMenuPicking {
  public private(set) var options: SidebarViewOptions
  public private(set) var repositories: [SidebarState.Repository]
  public private(set) var language: AppLanguage

  public private(set) var openSubmenu: SidebarViewMenuRow?
  public private(set) var highlightedRow: SidebarViewMenuRow?
  /// Index into `entries(of: openSubmenu)` when a submenu item is highlighted.
  public private(set) var highlightedSubIndex: Int?
  /// Scroll offset of the currently open submenu.
  @ObservationIgnored public var subOffset: CGFloat = 0
  /// True while the pointer is resting inside the diagonal grace cone toward the open submenu.
  @ObservationIgnored public private(set) var isWaiting = false

  @ObservationIgnored private var way: Way?
  private let button: CGRect
  private let screen: CGRect

  private struct Way {
    let from: CGPoint
    var distance: Double
    var since: TimeInterval
  }

  /// How long the pointer may rest on its diagonal way to the submenu before switching rows.
  static let restingTime = 0.1

  public init(
    options: SidebarViewOptions,
    repositories: [SidebarState.Repository],
    language: AppLanguage,
    button: CGRect,
    screen: CGRect
  ) {
    self.options = options
    self.repositories = repositories
    self.language = language
    self.button = button
    self.screen = screen
  }

  public func update(
    options: SidebarViewOptions,
    repositories: [SidebarState.Repository],
    language: AppLanguage
  ) {
    self.options = options
    self.repositories = repositories
    self.language = language
    if let row = highlightedRow, !isRowEnabled(row) { highlightedRow = nil }
    if let open = openSubmenu, let idx = highlightedSubIndex {
      let items = entries(of: open)
      if !items.indices.contains(idx) || !items[idx].isSelectable {
        highlightedSubIndex = nil
      }
    }
  }

  public func isRowEnabled(_ row: SidebarViewMenuRow) -> Bool {
    switch row {
    case .filterArchived: options.groupBy != .repository
    default: true
    }
  }

  public func entries(of row: SidebarViewMenuRow) -> [SidebarViewMenuSubEntry] {
    let s = language.strings.sidebar
    switch row {
    case .groupBy:
      return SidebarGroupBy.allCases.map { group in
        .choice(
          id: group.rawValue, label: group.label(in: language), provider: nil,
          isPicked: options.groupBy == group, action: .setGroupBy(group))
      }
    case .sortBy:
      return [.header(id: "h:threads", title: s.sortThreads)]
        + SidebarThreadSort.allCases.map { sort in
          .choice(
            id: "t:\(sort.rawValue)", label: sort.label(in: language), provider: nil,
            isPicked: options.threadSort == sort, action: .setThreadSort(sort))
        }
        + [.divider(id: "d:sort"), .header(id: "h:groups", title: s.sortGroups)]
        + SidebarGroupSort.allCases.map { sort in
          .choice(
            id: "g:\(sort.rawValue)", label: sort.label(in: language), provider: nil,
            isPicked: options.groupSort == sort, action: .setGroupSort(sort))
        }
    case .display:
      let primary: [SidebarDisplayField] = [.updatedAt, .repository, .pullRequest]
      let secondary: [SidebarDisplayField] = [.branch, .project]
      return primary.map { field in
        .choice(
          id: field.rawValue, label: field.label(in: language), provider: nil,
          isPicked: options.displayFields.contains(field), action: .toggleDisplay(field))
      }
        + [.divider(id: "d:display")]
        + secondary.map { field in
          .choice(
            id: field.rawValue, label: field.label(in: language), provider: nil,
            isPicked: options.displayFields.contains(field), action: .toggleDisplay(field))
        }
    case .filterStatus:
      return SidebarThreadStatus.allCases.map { status in
        .choice(
          id: status.rawValue, label: status.label(in: language), provider: nil,
          isPicked: options.filterStatuses.contains(status), action: .toggleStatus(status))
      }
    case .filterRepository:
      if repositories.isEmpty {
        return [.empty(id: "empty:repos", label: s.repositories)]
      }
      return repositories.map { repo in
        let label = repo.disambiguator.map { "\(repo.name) (\($0))" } ?? repo.name
        return .choice(
          id: repo.cwd, label: label, provider: nil,
          isPicked: options.filterRepositories.contains(repo.cwd), action: .toggleRepository(repo.cwd))
      }
    case .filterProvider:
      return ProviderKind.allCases.map { provider in
        .choice(
          id: provider.rawValue, label: provider.label, provider: provider,
          isPicked: options.filterProviders.contains(provider), action: .toggleProvider(provider))
      }
    case .filterArchived:
      return []
    }
  }

  public var layout: SidebarViewMenuLayout {
    var heights: [SidebarViewMenuRow: CGFloat] = [:]
    for row in SidebarViewMenuRow.allCases where row.hasSubmenu {
      heights[row] = SidebarViewMenuLayout.contentHeight(of: entries(of: row))
    }
    return SidebarViewMenuLayout(button: button, screen: screen, submenuHeights: heights)
  }

  private func show(_ row: SidebarViewMenuRow?) {
    way = nil
    highlightedSubIndex = nil
    guard row != openSubmenu else { return }
    openSubmenu = row
    subOffset = 0
  }

  // MARK: Pointer

  public func pointer(at point: CGPoint, time: TimeInterval) {
    let layout = layout
    let openEntries = openSubmenu.map(entries(of:)) ?? []
    isWaiting = false
    switch layout.target(at: point, open: openSubmenu, entries: openEntries, subOffset: subOffset) {
    case .subEntry(let index):
      way = nil
      if highlightedSubIndex != index { highlightedSubIndex = index }
    case .primary(let row):
      let targetSubmenu: SidebarViewMenuRow? = row.hasSubmenu ? row : nil
      if openSubmenu != nil && targetSubmenu != openSubmenu && isOnItsWay(at: point, time: time, in: layout) {
        highlightedSubIndex = nil
        isWaiting = true
        return
      }
      highlightedRow = isRowEnabled(row) ? row : nil
      show(targetSubmenu)
      if let targetSubmenu, let sub = layout.submenuRect(for: targetSubmenu) {
        way = Way(from: point, distance: Self.distance(from: point, to: sub, in: layout), since: time)
      }
    case .card:
      highlightedSubIndex = nil
    case nil:
      way = nil
      highlightedSubIndex = nil
    }
  }

  private func isOnItsWay(at point: CGPoint, time: TimeInterval, in layout: SidebarViewMenuLayout) -> Bool {
    guard let openSubmenu, let sub = layout.submenuRect(for: openSubmenu), var way else { return false }
    let distance = Self.distance(from: point, to: sub, in: layout)
    let start = Self.distance(from: way.from, to: sub, in: layout)
    guard start > 0, distance < start else { return false }
    let part = (start - distance) / start
    let top = way.from.y + (sub.minY - way.from.y) * part
    let bottom = way.from.y + (sub.maxY - way.from.y) * part
    guard point.y >= top, point.y <= bottom else { return false }
    if distance < way.distance {
      way.distance = distance
      way.since = time
      self.way = way
    }
    return time - way.since < Self.restingTime
  }

  private static func distance(from point: CGPoint, to sub: CGRect, in layout: SidebarViewMenuLayout) -> Double {
    sub.midX > layout.primary.midX ? sub.minX - point.x : point.x - sub.maxX
  }

  // MARK: Keyboard

  /// Moves highlight up or down in the active submenu or primary menu, skipping disabled rows and headings.
  public func move(by step: Int) {
    if let open = openSubmenu, let subIdx = highlightedSubIndex {
      let selectable = entries(of: open).enumerated().compactMap { $0.element.isSelectable ? $0.offset : nil }
      guard !selectable.isEmpty else { return }
      if let pos = selectable.firstIndex(of: subIdx) {
        highlightedSubIndex = selectable[(pos + step + selectable.count) % selectable.count]
      } else {
        highlightedSubIndex = step > 0 ? selectable.first : selectable.last
      }
      return
    }
    let enabled = SidebarViewMenuRow.allCases.filter(isRowEnabled)
    guard !enabled.isEmpty else { return }
    let nextRow: SidebarViewMenuRow
    if let current = highlightedRow, let pos = enabled.firstIndex(of: current) {
      nextRow = enabled[(pos + step + enabled.count) % enabled.count]
    } else {
      nextRow = step > 0 ? enabled[0] : enabled[enabled.count - 1]
    }
    highlightedRow = nextRow
    show(nextRow.hasSubmenu ? nextRow : nil)
  }

  /// Enters the highlighted row's submenu, highlighting the first picked item (or first selectable item).
  public func enter() {
    guard let row = highlightedRow, row.hasSubmenu else { return }
    show(row)
    let items = entries(of: row)
    let selectable = items.enumerated().filter(\.element.isSelectable)
    if let picked = selectable.first(where: { $0.element.isPicked }) {
      highlightedSubIndex = picked.offset
    } else {
      highlightedSubIndex = selectable.first?.offset
    }
  }

  /// Leaves the submenu back to the primary row.
  public func leave() {
    if highlightedSubIndex != nil {
      highlightedSubIndex = nil
    } else {
      show(nil)
    }
  }

  /// Activates the currently highlighted primary row or submenu choice; returns the action to perform (if any).
  public func activateHighlighted() -> SidebarViewMenuAction? {
    if let open = openSubmenu, let subIdx = highlightedSubIndex {
      return pickSubEntry(at: subIdx, in: open)
    }
    guard let row = highlightedRow, isRowEnabled(row) else { return nil }
    if row.hasSubmenu {
      enter()
      return nil
    }
    return clickPrimary(row)
  }

  public func clickPrimary(_ row: SidebarViewMenuRow) -> SidebarViewMenuAction? {
    guard isRowEnabled(row) else { return nil }
    switch row {
    case .filterArchived: return .toggleArchived
    default:
      if row.hasSubmenu {
        highlightedRow = row
        show(row)
      }
      return nil
    }
  }

  public func pickSubEntry(at index: Int, in row: SidebarViewMenuRow) -> SidebarViewMenuAction? {
    let items = entries(of: row)
    guard items.indices.contains(index) else { return nil }
    return items[index].action
  }
}
