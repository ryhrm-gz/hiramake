import CoreGraphics

/// Where the card of a menu with a single list goes on the screen, with y going down, and where its rows are in it.
/// Its measures are those of `ModelMenuLayout`.
public struct ListMenuLayout: Equatable, Sendable {
  /// How the card stands to the button.
  public struct Placement: Equatable, Sendable {
    /// In line with the button's start, instead of its end.
    let startsWithButton: Bool
    /// Above the button also where there is room below it.
    let prefersAbove: Bool
    /// A longer list is scrolled.
    let maxHeight: CGFloat

    public init(startsWithButton: Bool = false, prefersAbove: Bool = false, maxHeight: CGFloat = .infinity) {
      self.startsWithButton = startsWithButton
      self.prefersAbove = prefersAbove
      self.maxHeight = maxHeight
    }
  }

  /// Of a row that tells of a thread, in two lines.
  public static let threadRowHeight = 46.0

  /// How high the rows of each group are. There is a line between two groups.
  let groups: [[CGFloat]]
  public let card: CGRect

  /// The card goes to its side of the button, or to the other where only there is room. A list that fits on neither side
  /// is scrolled.
  public init(
    button: CGRect, screen: CGRect, width: CGFloat, groups: [[CGFloat]], placement: Placement = Placement()
  ) {
    self.groups = groups
    let gap = ModelMenuLayout.gap
    let margin = ModelMenuLayout.margin
    let height = min(2 * ModelMenuLayout.padding + Self.height(of: groups), placement.maxHeight)
    let below = screen.maxY - margin - button.maxY - gap
    let above = button.minY - gap - screen.minY - margin
    let opensUp = placement.prefersAbove ? height <= above || above > below : height > below && above > below
    let shown = min(height, opensUp ? above : below)
    let x = placement.startsWithButton ? button.minX : button.maxX - width
    card = CGRect(
      x: max(min(x, screen.maxX - margin - width), screen.minX + margin),
      y: opensUp ? button.minY - gap - shown : button.maxY + gap, width: width, height: shown)
  }

  /// The card has a corner at the pointer: its first, or that on the side where there is room.
  public init(pointer: CGPoint, screen: CGRect, width: CGFloat, groups: [[CGFloat]]) {
    self.groups = groups
    let room = screen.insetBy(dx: ModelMenuLayout.margin, dy: ModelMenuLayout.margin)
    let height = min(2 * ModelMenuLayout.padding + Self.height(of: groups), room.height)
    let x = pointer.x + width > room.maxX ? pointer.x - width : pointer.x
    let y = pointer.y + height > room.maxY ? pointer.y - height : pointer.y
    card = CGRect(x: max(x, room.minX), y: max(y, room.minY), width: width, height: height)
  }

  private static func height(of groups: [[CGFloat]]) -> CGFloat {
    groups.joined().reduce(0, +)
      + CGFloat(max(groups.count - 1, 0)) * ModelMenuLayout.dividerHeight
  }

  /// The row at `point` while the list is scrolled by `offset`.
  public func row(at point: CGPoint, offset: CGFloat) -> Int? {
    guard card.contains(point) else { return nil }
    var y = point.y - card.minY - ModelMenuLayout.padding + offset
    var row = 0
    for group in groups {
      for height in group {
        if y < 0 { return nil }
        if y < height { return row }
        y -= height
        row += 1
      }
      y -= ModelMenuLayout.dividerHeight
    }
    return nil
  }
}
