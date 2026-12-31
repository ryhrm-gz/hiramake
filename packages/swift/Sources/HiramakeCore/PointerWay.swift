import CoreGraphics
import Foundation

/// The pointer's way from a row of a menu to its choices, on a card beside it. It may cross other rows.
struct PointerWay {
  /// How long the pointer may rest on its way before the row below it opens.
  static let restingTime = 0.1

  /// Where the pointer was last on the row.
  private let start: CGPoint
  /// How far it still was from the choices when it last got nearer to them, and when that was.
  private var distance: Double
  private var since: TimeInterval

  init(from start: CGPoint, to choices: CGRect, beside menu: CGRect, time: TimeInterval) {
    self.start = start
    distance = Self.distance(from: start, to: choices, beside: menu)
    since = time
  }

  /// Whether the pointer still gets nearer to the choices, between the lines from where it left their row to their
  /// corners.
  mutating func goesOn(at point: CGPoint, to choices: CGRect, beside menu: CGRect, time: TimeInterval) -> Bool {
    let left = Self.distance(from: point, to: choices, beside: menu)
    let whole = Self.distance(from: start, to: choices, beside: menu)
    guard whole > 0, left < whole else { return false }
    let part = (whole - left) / whole
    let top = start.y + (choices.minY - start.y) * part
    let bottom = start.y + (choices.maxY - start.y) * part
    guard point.y >= top, point.y <= bottom else { return false }
    if left < distance {
      distance = left
      since = time
    }
    return time - since < Self.restingTime
  }

  /// To the side of the choices that is at the menu.
  private static func distance(from point: CGPoint, to choices: CGRect, beside menu: CGRect) -> Double {
    choices.midX > menu.midX ? choices.minX - point.x : point.x - choices.maxX
  }
}
