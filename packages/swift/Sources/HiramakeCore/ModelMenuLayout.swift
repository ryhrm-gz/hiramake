import CoreGraphics

/// Where the cards of an open `ModelMenu` go on the screen, with y going down: the menu at its button, and the choices
/// of one of its rows beside it.
public struct ModelMenuLayout: Equatable, Sendable {
  public enum Target: Equatable, Sendable {
    case section(Int)
    case item(Int)
    /// On a card, but on none of its rows.
    case card
  }

  public static let rowHeight = 30.0
  /// Around the rows of a card.
  public static let padding = 6.0
  public static let dividerHeight = 9.0
  /// From the button.
  static let gap = 6.0
  public static let menuWidth = 250.0
  private static let itemsWidth = 210.0
  /// The cards lie a little over each other, so that the pointer gets from one to the other.
  private static let overlap = 4.0
  /// From the edges of the screen.
  static let margin = 8.0

  let screen: CGRect
  /// How many choices each row has.
  let counts: [Int]
  /// The first row, the provider's, has a line below it.
  let dividesFirst: Bool
  public let opensUp: Bool
  public let menu: CGRect

  public init(button: CGRect, window: CGRect, screen: CGRect, counts: [Int], dividesFirst: Bool) {
    self.screen = screen
    self.counts = counts
    self.dividesFirst = dividesFirst && counts.count > 1
    let height = Self.height(sections: counts.count, isDivided: self.dividesFirst)
    // By the highest it gets, so that it stays on its side as rows come and go.
    let most = Self.height(sections: 3, isDivided: true) + Self.gap
    let below = min(window.maxY, screen.maxY) - button.maxY
    let above = button.minY - screen.minY
    opensUp = below < most && above >= most
    let mostX = screen.maxX - Self.margin - Self.menuWidth
    let x = min(max(button.maxX - Self.menuWidth, screen.minX + Self.margin), mostX)
    let y = opensUp ? button.minY - Self.gap - height : button.maxY + Self.gap
    menu = CGRect(x: x, y: y, width: Self.menuWidth, height: height)
  }

  private static func height(sections count: Int, isDivided: Bool) -> CGFloat {
    2 * padding + CGFloat(count) * rowHeight + (isDivided ? dividerHeight : 0)
  }

  /// A row of the menu.
  public func section(_ index: Int) -> CGRect {
    let divider = dividesFirst && index > 0 ? Self.dividerHeight : 0
    return CGRect(
      x: menu.minX, y: menu.minY + Self.padding + CGFloat(index) * Self.rowHeight + divider, width: menu.width,
      height: Self.rowHeight)
  }

  /// The card with the choices of a row, in line with it. Those that don't fit on the screen are scrolled to.
  public func items(of index: Int) -> CGRect {
    let row = section(index)
    let most = screen.height - 2 * Self.margin
    let height = min(2 * Self.padding + CGFloat(max(counts[index], 1)) * Self.rowHeight, most)
    let right = menu.maxX - Self.overlap
    let fits = right + Self.itemsWidth <= screen.maxX - Self.margin
    let y = opensUp ? row.maxY + Self.padding - height : row.minY - Self.padding
    return CGRect(
      x: fits ? right : menu.minX - Self.itemsWidth + Self.overlap,
      y: min(max(y, screen.minY + Self.margin), screen.maxY - Self.margin - height), width: Self.itemsWidth,
      height: height)
  }

  /// All that the cards can take.
  public var area: CGRect { counts.indices.reduce(menu) { $0.union(items(of: $1)) } }

  /// What is at `point` while the choices of the row `open` are shown, scrolled by `offset`.
  public func target(at point: CGPoint, open: Int?, offset: CGFloat) -> Target? {
    if let open, items(of: open).contains(point) {
      let y = point.y - items(of: open).minY - Self.padding + offset
      let index = Int((y / Self.rowHeight).rounded(.down))
      return (0..<counts[open]).contains(index) ? .item(index) : .card
    }
    guard menu.contains(point) else { return nil }
    return counts.indices.first { section($0).contains(point) }.map { .section($0) } ?? .card
  }
}
