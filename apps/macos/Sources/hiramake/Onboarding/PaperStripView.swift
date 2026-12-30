import HiramakeCore
import HiramakeMac
import SwiftUI

/// The `PaperStrip` in the colors of the app's icon, with its middle at `center`. All of it can be animated.
@Animatable
struct PaperStripView: View {
  var center: CGPoint
  /// Of the icon's own size.
  var scale: Double
  /// How many folds are done, also in part.
  var folds: Double
  var press: Double
  /// From below the view, at 0, to its place, at 1.
  var rise: Double
  /// How far a gleam has gone over the paper. There is none at 0 and 1.
  var glint: Double

  var body: some View {
    Canvas { context, _ in
      context.translateBy(x: center.x, y: center.y)
      context.scaleBy(x: scale, y: scale)
      context.translateBy(x: -PaperStrip.side / 2, y: -PaperStrip.side / 2 + (1 - rise) * 1000)
      let strip = PaperStrip(folds: folds, press: press)
      context.draw(strip)
      if glint > 0 && glint < 1 { context.drawGlint(at: glint, over: strip) }
    }
  }
}

/// The colors of each piece along its gradient, as in the icon.
private enum Paper {
  static let front = PaperColor(0xf8f4e6)
  static let stem: [PaperColor] = [0xfffcf0, 0xf8f4e6, 0xefe9d8, 0xe3dcc8]
  static let arm: [PaperColor] = [0xece6d5, 0xf7f3e4, 0xfffcf0, 0xfaf6e8]
  static let flap: [PaperColor] = [0xeee8d7, 0xdfd8c5, 0xcec6b2]
  static let leg: [PaperColor] = [0xddd6c3, 0xf7f2e4, 0xe0d9c6]
  /// The back of the strip, and that where little light gets.
  static let orange = PaperColor(0xda702c)
  static let rust = PaperColor(0x9d4310)
}

private struct PaperColor: ExpressibleByIntegerLiteral {
  let rgb: SIMD3<Double>

  init(rgb: SIMD3<Double>) { self.rgb = rgb }

  init(_ hex: Int) {
    rgb = SIMD3(Double(hex >> 16 & 0xff), Double(hex >> 8 & 0xff), Double(hex & 0xff)) / 255
  }

  init(integerLiteral hex: Int) { self.init(hex) }

  func mixed(with other: PaperColor, _ t: Double) -> PaperColor { PaperColor(rgb: rgb + (other.rgb - rgb) * t) }

  func lit(_ light: Double) -> PaperColor {
    PaperColor(rgb: (rgb * light).clamped(lowerBound: .zero, upperBound: .one))
  }

  var color: Color { Color(.sRGB, red: rgb.x, green: rgb.y, blue: rgb.z) }
}

/// The orange that shows inside the folds of the icon.
private struct Lining {
  let path: Path
  let start: CGPoint
  let end: CGPoint
  let colors: [PaperColor]

  static let all = [
    // Along the stem.
    Lining(
      path: Path { path in
        path.move(to: CGPoint(x: 402, y: 167))
        path.addLine(to: CGPoint(x: 407, y: 167))
        path.addCurve(
          to: CGPoint(x: 420, y: 446), control1: CGPoint(x: 414, y: 252), control2: CGPoint(x: 420, y: 356))
        path.addCurve(
          to: CGPoint(x: 408, y: 857), control1: CGPoint(x: 420, y: 556), control2: CGPoint(x: 417, y: 708))
        path.addLine(to: CGPoint(x: 402, y: 857))
        path.closeSubpath()
      },
      start: CGPoint(x: 0, y: 167), end: CGPoint(x: 0, y: 857),
      colors: [0x9e4010, 0xda702c, 0xcb6120, 0x9d4310, 0x652708]),
    // Below the arm.
    Lining(
      path: Path { path in
        path.addLines([
          CGPoint(x: 406, y: 577), CGPoint(x: 618, y: 453), CGPoint(x: 618, y: 483), CGPoint(x: 406, y: 606),
        ])
        path.closeSubpath()
      },
      start: CGPoint(x: 406, y: 606), end: CGPoint(x: 618, y: 453),
      colors: [0x8c370d, 0xd46825, 0xda702c, 0x8f390e]),
    // Along the leg.
    Lining(
      path: Path { path in
        path.move(to: CGPoint(x: 618, y: 456))
        path.addLine(to: CGPoint(x: 602, y: 466))
        path.addCurve(
          to: CGPoint(x: 613, y: 857), control1: CGPoint(x: 602, y: 560), control2: CGPoint(x: 606, y: 708))
        path.addLine(to: CGPoint(x: 620, y: 857))
        path.closeSubpath()
      },
      start: CGPoint(x: 0, y: 456), end: CGPoint(x: 0, y: 857),
      colors: [0x8c370d, 0xda702c, 0xc4591a, 0x6b2b0a]),
  ]
}

extension GraphicsContext {
  /// In the order the pieces lie on each other.
  fileprivate func draw(_ strip: PaperStrip) {
    drawGround(of: strip)
    if strip.isFolded { drawLeg(of: strip) } else { drawSlices(of: strip) }
    if let shoulder = strip.shoulder { drawShoulder(shoulder, of: strip) }
    drawShade(of: strip)
    drawLining(strip.press)
    drawStem(of: strip)
  }

  /// All of it in one color, for the shadow it casts together. It is higher up while it folds.
  private func drawGround(of strip: PaperStrip) {
    var outline = Path(polygon: PaperStrip.stem)
    if let shoulder = strip.shoulder { outline.addPath(Path(polygon: shoulder.outline)) }
    if strip.isFolded { outline.addPath(Path(polygon: strip.leg)) }
    let slices = strip.slices
    for slice in slices { outline.addPath(Path(polygon: slice.points)) }
    let lift = sin(.pi * PaperStrip.eased(strip.progress))
    fill(outline, blur: 26 + 34 * lift, y: 12 + 32 * lift, opacity: 0.42)
  }

  private func fill(_ path: Path, blur: Double, y: Double, opacity: Double) {
    drawLayer { layer in
      layer.addFilter(.shadow(color: .black.opacity(opacity), radius: blur / 2, y: y))
      layer.fill(path, with: .color(Paper.front.color))
    }
  }

  private func drawSlices(of strip: PaperStrip) {
    let slices = strip.slices
    for slice in slices {
      // The first fold has brought the back to the front.
      let isBack = (strip.fold == 1) != slice.isTurned
      let base = isBack ? Paper.rust.mixed(with: Paper.orange, min(1, 0.35 + 0.65 * slice.flatness)) : Paper.front
      let shading = Shading.color(base.lit(0.42 + 0.58 * slice.light).color)
      let path = Path(polygon: slice.points)
      fill(path, with: shading)
      // Or there would be lines between them, and at a crease that is still flat.
      if slices.count > 1 {
        stroke(path, with: shading)
      } else {
        stroke(Path(polygon: Array(slice.points.prefix(2))), with: shading, lineWidth: 6)
      }
    }
  }

  /// The back of the strip as it lands, which turns into the icon's leg from the top down.
  private func drawLeg(of strip: PaperStrip) {
    let path = Path(polygon: strip.leg)
    let colors = (0...12).map { step in
      let place = Double(step) / 12
      let own =
        place < 0.44
        ? Paper.leg[0].mixed(with: Paper.leg[1], place / 0.44)
        : Paper.leg[1].mixed(with: Paper.leg[2], (place - 0.44) / 0.56)
      return Paper.orange.mixed(with: own, PaperStrip.eased((strip.press * 1.5 - 0.25 - place) * 4 + 0.5))
    }
    fill(path, colors, from: CGPoint(x: 660, y: 422), to: CGPoint(x: 690, y: 858))
    shade(path, [0.28, 0.12, 0.05, 0.015, 0], from: CGPoint(x: 680, y: 422), to: CGPoint(x: 690, y: 595))
  }

  private func drawShoulder(_ shoulder: PaperStrip.Shoulder, of strip: PaperStrip) {
    let part = PaperStrip.eased(strip.progress * 1.4)
    fill(Path(polygon: shoulder.outline), blur: 20, y: 10, opacity: 0.35 * part)
    fill(
      Path(polygon: shoulder.arm), Paper.arm, from: CGPoint(x: 425, y: 543), to: CGPoint(x: 650, y: 351), opacity: part)
    fill(
      Path(polygon: shoulder.flap), Paper.flap, from: CGPoint(x: 580, y: 310), to: CGPoint(x: 758, y: 446),
      opacity: part)
  }

  /// On the arm, where it comes out from behind the stem.
  private func drawShade(of strip: PaperStrip) {
    let part: Double =
      switch strip.fold {
      case 0: 0
      case 1: PaperStrip.eased(strip.progress * 1.6 - 0.6)
      default: 1
      }
    let path = Path(polygon: [
      CGPoint(x: 404, y: 414), CGPoint(x: 490, y: 363), CGPoint(x: 490, y: 534), CGPoint(x: 404, y: 584),
    ])
    shade(path, [0.24 * part, 0.07 * part, 0], from: CGPoint(x: 404, y: 0), to: CGPoint(x: 480, y: 0))
  }

  private func drawLining(_ press: Double) {
    guard press > 0 else { return }
    for lining in Lining.all {
      fill(lining.path, lining.colors, from: lining.start, to: lining.end, opacity: press)
    }
  }

  private func drawStem(of strip: PaperStrip) {
    let path = Path(polygon: PaperStrip.stem)
    // It has nothing to stand out from until the strip is behind it.
    let part = strip.fold == 0 ? PaperStrip.eased(strip.progress * 1.5) : 1
    fill(path, blur: 24, y: 9, opacity: 0.5 * part)
    fill(path, Paper.stem, from: CGPoint(x: 285, y: 166), to: CGPoint(x: 385, y: 858), opacity: part)
  }

  fileprivate func drawGlint(at place: Double, over strip: PaperStrip) {
    var outline = Path(polygon: PaperStrip.stem)
    if let shoulder = strip.shoulder { outline.addPath(Path(polygon: shoulder.outline)) }
    outline.addPath(Path(polygon: strip.leg))
    let x = 80 + 920 * place
    fill(
      outline,
      with: .linearGradient(
        Gradient(colors: [.white.opacity(0), .white.opacity(0.7), .white.opacity(0)]),
        startPoint: CGPoint(x: x - 130, y: 400), endPoint: CGPoint(x: x + 130, y: 560)))
  }

  private func fill(
    _ path: Path, _ colors: [PaperColor], from start: CGPoint, to end: CGPoint, opacity: Double = 1
  ) {
    let gradient = Gradient(colors: colors.map { $0.color.opacity(opacity) })
    fill(path, with: .linearGradient(gradient, startPoint: start, endPoint: end))
  }

  private func shade(_ path: Path, _ opacities: [Double], from start: CGPoint, to end: CGPoint) {
    let gradient = Gradient(colors: opacities.map { .black.opacity($0) })
    fill(path, with: .linearGradient(gradient, startPoint: start, endPoint: end))
  }
}

extension Path {
  fileprivate init(polygon: [CGPoint]) {
    self.init()
    addLines(polygon)
    closeSubpath()
  }
}
