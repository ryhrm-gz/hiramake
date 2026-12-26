import CoreGraphics

/// Where the card of a menu with a single list goes on the screen, with y going down, and where its rows are in it.
/// Its measures are those of `ModelMenuLayout`.
public struct ListMenuLayout: Equatable, Sendable {
  /// How many rows each group has. There is a line between two groups.
  let groups: [Int]
  public let card: CGRect

  /// The card goes below the button, up to its end, or above it where only there is room. A list that fits on neither
  /// side is scrolled.
  public init(button: CGRect, screen: CGRect, width: CGFloat, groups: [Int]) {
    self.groups = groups
    let gap = ModelMenuLayout.gap
    let margin = ModelMenuLayout.margin
    let height = 2 * ModelMenuLayout.padding + Self.height(of: groups)
    let below = screen.maxY - margin - button.maxY - gap
    let above = button.minY - gap - screen.minY - margin
    let opensUp = height > below && above > below
    let shown = min(height, opensUp ? above : below)
    card = CGRect(
      x: max(min(button.maxX, screen.maxX - margin) - width, screen.minX + margin),
      y: opensUp ? button.minY - gap - shown : button.maxY + gap, width: width, height: shown)
  }

  /// The card has a corner at the pointer: its first, or that on the side where there is room.
  public init(pointer: CGPoint, screen: CGRect, width: CGFloat, groups: [Int]) {
    self.groups = groups
    let room = screen.insetBy(dx: ModelMenuLayout.margin, dy: ModelMenuLayout.margin)
    let height = min(2 * ModelMenuLayout.padding + Self.height(of: groups), room.height)
    let x = pointer.x + width > room.maxX ? pointer.x - width : pointer.x
    let y = pointer.y + height > room.maxY ? pointer.y - height : pointer.y
    card = CGRect(x: max(x, room.minX), y: max(y, room.minY), width: width, height: height)
  }

  private static func height(of groups: [Int]) -> CGFloat {
    CGFloat(groups.reduce(0, +)) * ModelMenuLayout.rowHeight
      + CGFloat(max(groups.count - 1, 0)) * ModelMenuLayout.dividerHeight
  }

  /// The row at `point` while the list is scrolled by `offset`.
  public func row(at point: CGPoint, offset: CGFloat) -> Int? {
    guard card.contains(point) else { return nil }
    var y = point.y - card.minY - ModelMenuLayout.padding + offset
    var first = 0
    for count in groups {
      let row = Int((y / ModelMenuLayout.rowHeight).rounded(.down))
      if row < 0 { return nil }
      if row < count { return first + row }
      y -= CGFloat(count) * ModelMenuLayout.rowHeight + ModelMenuLayout.dividerHeight
      first += count
    }
    return nil
  }
}
