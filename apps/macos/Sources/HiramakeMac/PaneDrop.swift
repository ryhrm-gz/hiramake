import CoreGraphics
import HiramakeCore

/// Where a tab that is dragged out of its strip would land: among another pane's tabs, or at a side of a pane, in a new
/// pane of its own.
public struct PaneDrop: Equatable, Sendable {
  public let pane: String
  /// Nil is among the pane's tabs.
  public let side: PaneSide?
  /// What of the page the tab would take.
  public let frame: CGRect

  /// How much of a pane's width or height, from each edge, is that side's. What is left in the middle is the pane's own.
  static let edge = 0.3

  init(pane: String, side: PaneSide?, frame: CGRect) {
    self.pane = pane
    self.side = side
    self.frame = frame
  }

  /// Nil where the tab would stay as it is, or there is no pane. `point` is in the page, and `source` is the pane the
  /// tab is in.
  public init?(
    at point: CGPoint, from source: String, panes: [WindowFrame.Pane], places: [String: PagePlace],
    toolbarHeight: Double
  ) {
    let over = panes.lazy.compactMap { pane in places[pane.id].map { (pane: pane, frame: $0.frame) } }
      .first { $0.frame.contains(point) }
    guard let over else { return nil }
    let head = over.pane.state.top ? toolbarHeight : PaneState.headHeight
    let body = over.frame.divided(atDistance: min(head, over.frame.height), from: .minYEdge).remainder
    let side = point.y < body.minY ? nil : Self.side(of: point, in: body)
    let isOwn = over.pane.id == source
    // A pane's only tab has it to itself already.
    if isOwn && (side == nil || over.pane.state.tabs.count < 2) { return nil }
    pane = over.pane.id
    self.side = side
    frame =
      switch side {
      case nil: body
      case .left: body.divided(atDistance: body.width / 2, from: .minXEdge).slice
      case .right: body.divided(atDistance: body.width / 2, from: .maxXEdge).slice
      case .top: body.divided(atDistance: body.height / 2, from: .minYEdge).slice
      case .bottom: body.divided(atDistance: body.height / 2, from: .maxYEdge).slice
      }
  }

  /// The side whose edge the point is nearest to, if it is near any.
  private static func side(of point: CGPoint, in body: CGRect) -> PaneSide? {
    guard body.width > 0, body.height > 0 else { return nil }
    let x = (point.x - body.minX) / body.width
    let y = (point.y - body.minY) / body.height
    let nearest = [(PaneSide.left, x), (.right, 1 - x), (.top, y), (.bottom, 1 - y)].min { $0.1 < $1.1 }
    return nearest.flatMap { $0.1 < edge ? $0.0 : nil }
  }
}
