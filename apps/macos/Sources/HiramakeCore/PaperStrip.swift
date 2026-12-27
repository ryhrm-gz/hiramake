import CoreGraphics

/// A strip of paper that three folds turn into the "h" of the app's icon: up behind the stem, out to the right, and
/// down as the leg. The places are those of the icon, `side` by `side` with y down.
public struct PaperStrip: Equatable, Sendable {
  /// A piece of what is being folded, narrow enough to be flat.
  public struct Slice: Equatable, Sendable {
    public let points: [CGPoint]
    /// How much light falls on it: 1 as on paper that lies flat.
    public let light: Double
    /// Whether it shows its back.
    public let isTurned: Bool
    /// 1 where it lies flat, 0 where it is seen from its edge.
    public let flatness: Double
  }

  /// The upper end of the leg, over which the strip turns down.
  public struct Shoulder: Equatable, Sendable {
    public let root: [CGPoint]
    public let peak: CGPoint
    public let edge: CGPoint
    public let inner: CGPoint

    public var outline: [CGPoint] { [root[0], peak, edge, inner, root[1]] }
    public var arm: [CGPoint] { [root[0], peak, inner, root[1]] }
    public var flap: [CGPoint] { [peak, edge, inner] }
  }

  public static let side: CGFloat = 1024
  public static let foldCount = 3
  public static let stem = [
    CGPoint(x: 264, y: 166), CGPoint(x: 406, y: 166), CGPoint(x: 406, y: 858), CGPoint(x: 264, y: 858),
  ]

  /// The fold that is under way, from 0, and how far it is. After the last it stays at that, done.
  public let fold: Int
  public let progress: Double
  /// From paper as it falls, at 0, to the drawing of the icon, at 1.
  public let press: Double

  public init(folds: Double, press: Double = 0) {
    let folds = min(Double(Self.foldCount), max(0, folds))
    fold = min(Self.foldCount - 1, Int(folds + 1e-6))
    progress = min(1, max(0, folds - Double(fold)))
    self.press = press
  }

  public var isFolded: Bool { fold == Self.foldCount - 1 && progress >= 1 }

  /// What lies beyond the crease of `fold`, its far end last. None once all is folded: that is the `leg`.
  public var slices: [Slice] { isFolded ? [] : Self.creases[fold].bend(progress, vanishingX: fold == 0 ? 335 : 512) }

  /// Nil until the strip has gone out to the right.
  public var shoulder: Shoulder? {
    guard fold == Self.foldCount - 1 else { return nil }
    let crease = Self.creases[2]
    return Shoulder(
      root: [
        CGPoint(x: 404, y: 416.6).mixed(with: CGPoint(x: 404, y: 414), press),
        CGPoint(x: 404, y: 581.4).mixed(with: CGPoint(x: 404, y: 584), press),
      ],
      peak: crease.start.mixed(with: CGPoint(x: 580, y: 310), press),
      edge: crease.end.mixed(with: CGPoint(x: 758, y: 446), press),
      inner: CGPoint(x: 672, y: 423).mixed(with: CGPoint(x: 672, y: 426), press))
  }

  /// The end of the strip once all is folded.
  public var leg: [CGPoint] {
    [
      CGPoint(x: 616, y: 440).mixed(with: CGPoint(x: 616, y: 452), press),
      CGPoint(x: 687, y: 400).mixed(with: CGPoint(x: 672, y: 422), press),
      CGPoint(x: 758, y: 372).mixed(with: CGPoint(x: 758, y: 444), press),
      CGPoint(x: 758, y: 858), CGPoint(x: 616, y: 858),
    ]
  }

  /// Slow at both ends.
  public static func eased(_ t: Double) -> Double {
    let t = min(1, max(0, t))
    return t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) * (2 - 2 * t) * (2 - 2 * t) / 2
  }

  /// In the order they are folded in.
  static let creases: [Crease] = {
    let up = CGVector(dx: 0, dy: -1)
    let down = CGVector(dx: 0, dy: 1)
    let slope = -0.5903
    let out = CGVector(dx: 1, dy: slope).normalized
    let bottom = Crease(CGPoint(x: 264, y: 858), CGPoint(x: 406, y: 858), toward: down)
    let top = Crease(at: CGPoint(x: 335, y: 499 - slope * 69), from: up, to: out, x: 264...406)
    let corner = Crease(at: CGPoint(x: 687, y: 499 + slope * 283), from: out, to: down, x: 616...758)
    // From the end of the leg back: how long the strip is beyond each crease, at both of its edges.
    let leg = (858 - corner.start.y, 858 - corner.end.y)
    let arm = (top.start.distance(to: corner.end) + leg.1, top.end.distance(to: corner.start) + leg.0)
    let back = (858 - top.start.y + arm.0, 858 - top.end.y + arm.1)
    return [bottom.beyond(back), top.beyond(arm), corner.beyond(leg)]
  }()
}

/// Where the strip folds, and what is beyond that before it does.
struct Crease: Equatable, Sendable {
  let start: CGPoint
  let end: CGPoint
  /// The way the strip goes on before it is folded.
  let direction: CGVector
  /// How far, from `start` and from `end`.
  var lengths: (CGFloat, CGFloat) = (0, 0)

  static func == (one: Crease, other: Crease) -> Bool {
    one.start == other.start && one.end == other.end && one.direction == other.direction && one.lengths == other.lengths
  }

  init(_ start: CGPoint, _ end: CGPoint, toward direction: CGVector) {
    self.start = start
    self.end = end
    self.direction = direction
  }

  /// The one through `point` that has a strip coming from `from` go on to `to`.
  init(at point: CGPoint, from: CGVector, to: CGVector, x: ClosedRange<CGFloat>) {
    let along = CGVector(dx: from.dx + to.dx, dy: from.dy + to.dy).normalized
    func at(_ x: CGFloat) -> CGPoint { point + along * ((x - point.x) / along.dx) }
    self.init(at(x.lowerBound), at(x.upperBound), toward: from)
  }

  func beyond(_ lengths: (CGFloat, CGFloat)) -> Crease {
    var crease = self
    crease.lengths = lengths
    return crease
  }

  /// Paper bends only one way: in slices along the crease, each at an angle of its own, the far ones behind the near.
  func bend(_ progress: Double, vanishingX: CGFloat) -> [PaperStrip.Slice] {
    let along = (end - start).normalized
    var away = CGVector(dx: -along.dy, dy: along.dx)
    if away.dot(direction) < 0 { away = away * -1 }
    // In the crease's own terms: x along it, y away from it.
    let flap = [start, end, end + direction * lengths.1, start + direction * lengths.0].map {
      CGPoint(x: ($0 - start).dot(along), y: ($0 - start).dot(away))
    }
    let reach = flap.map(\.y).max() ?? 0
    let count = progress <= 0 || progress >= 1 ? 1 : 60
    let step = reach / CGFloat(count)
    var far: CGFloat = 0
    var height: CGFloat = 0
    return (0..<count).compactMap { index in
      let lag = 0.42 * (Double(index) + 0.5) / Double(count)
      let angle = Double.pi * PaperStrip.eased(progress * 1.42 - lag)
      let (c, s) = (cos(angle), sin(angle))
      let (nearFar, nearHeight, near) = (far, height, CGFloat(index) * step)
      far += step * c
      height -= step * s
      let points = flap.clipped { $0.y - near }.clipped { near + step - $0.y }.map { point in
        let distance = nearFar + (point.y - near) * c
        let place = start + along * point.x + away * distance
        let scale = Self.eyeDistance / (Self.eyeDistance - nearHeight + (point.y - near) * s)
        return CGPoint(x: vanishingX + (place.x - vanishingX) * scale, y: 512 + (place.y - 512) * scale)
      }
      guard points.count > 2 else { return nil }
      // It comes from the top left.
      let light = abs((away.dx * -0.42 + away.dy * -0.5) * s + c)
      return PaperStrip.Slice(points: points, light: min(light, 1.06), isTurned: angle > .pi / 2, flatness: abs(c))
    }
  }

  private static let eyeDistance: CGFloat = 2400
}

extension [CGPoint] {
  /// What of the polygon is where `side` is not negative, for a straight line.
  fileprivate func clipped(_ side: (CGPoint) -> CGFloat) -> [CGPoint] {
    indices.flatMap { index in
      let (point, next) = (self[index], self[(index + 1) % count])
      let (here, there) = (side(point), side(next))
      return (here >= 0 ? [point] : []) + (here * there < 0 ? [point.mixed(with: next, here / (here - there))] : [])
    }
  }
}

extension CGPoint {
  fileprivate static func + (point: CGPoint, way: CGVector) -> CGPoint {
    CGPoint(x: point.x + way.dx, y: point.y + way.dy)
  }

  fileprivate static func - (point: CGPoint, other: CGPoint) -> CGVector {
    CGVector(dx: point.x - other.x, dy: point.y - other.y)
  }

  fileprivate func distance(to other: CGPoint) -> CGFloat { hypot(x - other.x, y - other.y) }

  fileprivate func mixed(with other: CGPoint, _ t: Double) -> CGPoint {
    CGPoint(x: x + (other.x - x) * t, y: y + (other.y - y) * t)
  }
}

extension CGVector {
  fileprivate static func * (way: CGVector, factor: CGFloat) -> CGVector {
    CGVector(dx: way.dx * factor, dy: way.dy * factor)
  }

  fileprivate var normalized: CGVector { self * (1 / hypot(dx, dy)) }

  fileprivate func dot(_ other: CGVector) -> CGFloat { dx * other.dx + dy * other.dy }
}
