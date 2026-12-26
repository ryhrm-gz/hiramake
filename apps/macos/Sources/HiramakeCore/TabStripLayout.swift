import CoreGraphics

/// How wide each tab of a strip is, and where the tabs are while one is dragged.
///
/// They share the room evenly. Where that is too little for a title, its tab keeps what it needs and the others share the
/// rest. Once none has any to spare they scroll. So a tab that is cut off at the strip's edge has no empty ends that
/// would be all there is to see of it.
public struct TabStripLayout: Equatable, Sendable {
  /// No title gets more than this while the tabs scroll.
  public static let widestNeed: CGFloat = 120

  public let widths: [CGFloat]
  /// Whether the tabs are wider than the room.
  public let scrolls: Bool

  /// `needs` is how wide each tab is with its whole title and no more.
  public init(needs: [CGFloat], room: CGFloat) {
    let needs = needs.map { min($0, Self.widestNeed) }
    var sharing = Array(needs.indices)
    var left = room
    var share: CGFloat = 0
    while !sharing.isEmpty {
      share = left / CGFloat(sharing.count)
      let tooWide = sharing.filter { needs[$0] > share }
      if tooWide.isEmpty { break }
      left -= tooWide.reduce(0) { $0 + needs[$1] }
      sharing.removeAll { needs[$0] > share }
    }
    var widths = needs
    for index in sharing { widths[index] = share }
    self.widths = widths
    scrolls = widths.reduce(0, +) > room + 1
  }

  /// The index that the tab at `from` would land at, of the first `movable` ones, when it is dragged by `offset`. It
  /// passes another once it covers half of it.
  public func target(from: Int, offset: CGFloat, movable: Int) -> Int {
    var target = from
    var passed: CGFloat = 0
    if offset > 0 {
      while target + 1 < movable, offset >= passed + widths[target + 1] / 2 {
        target += 1
        passed += widths[target]
      }
    } else {
      while target > 0, -offset >= passed + widths[target - 1] / 2 {
        target -= 1
        passed += widths[target]
      }
    }
    return target
  }

  /// How far the tab at `index` is from its place while the one at `from` is dragged by `offset`: that one follows the
  /// pointer among the `movable` ones, and those it passes make way for it.
  public func offset(of index: Int, from: Int, offset: CGFloat, movable: Int) -> CGFloat {
    if index == from {
      let before = widths[..<from].reduce(0, +)
      let after = widths[..<movable].dropFirst(from + 1).reduce(0, +)
      return min(max(offset, -before), after)
    }
    let target = target(from: from, offset: offset, movable: movable)
    if index > from && index <= target { return -widths[from] }
    if index < from && index >= target { return widths[from] }
    return 0
  }
}
