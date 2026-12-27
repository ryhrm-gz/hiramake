import AppKit

/// The "h" on its way from the onboarding to the menu bar, over all windows.
@MainActor
enum IconFlight {
  private static let duration = 0.86

  /// Answers when it is there. Both places are on `screen`.
  static func fly(_ icon: NSImage, from start: NSRect, to end: NSRect, on screen: NSScreen) async {
    let panel = NSPanel(
      contentRect: screen.frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isReleasedWhenClosed = false
    panel.backgroundColor = .clear
    panel.isOpaque = false
    panel.hasShadow = false
    panel.ignoresMouseEvents = true
    panel.hidesOnDeactivate = false
    // The menu bar's own icons are below this.
    panel.level = .popUpMenu
    panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]

    let layer = CALayer()
    layer.contents = icon
    layer.bounds.size = start.size
    let ground = NSView()
    ground.wantsLayer = true
    panel.contentView = ground
    ground.layer?.addSublayer(layer)
    let (from, to) = (panel.convertFromScreen(start), panel.convertFromScreen(end))
    layer.position = CGPoint(x: to.midX, y: to.midY)
    layer.opacity = 0
    layer.add(motion(from: from, to: to), forKey: "flight")
    panel.orderFrontRegardless()
    try? await Task.sleep(for: .seconds(duration))
    panel.close()
  }

  private static func motion(from: NSRect, to: NSRect) -> CAAnimation {
    let position = CAKeyframeAnimation(keyPath: "position")
    let path = CGMutablePath()
    path.move(to: CGPoint(x: from.midX, y: from.midY))
    // It sinks a little before it goes up.
    path.addQuadCurve(
      to: CGPoint(x: to.midX, y: to.midY),
      control: CGPoint(x: (from.midX + to.midX) / 2, y: (from.midY + to.midY) / 2 - 60))
    position.path = path

    // The same share smaller in each moment, as what goes away from the eye.
    let steps = 24
    let scale = CAKeyframeAnimation(keyPath: "transform.scale")
    scale.values = (0...steps).map { pow(to.width / from.width, Double($0) / Double(steps)) }

    // The icon of the menu bar takes its place.
    let opacity = CAKeyframeAnimation(keyPath: "opacity")
    opacity.values = [1, 1, 0]
    opacity.keyTimes = [0, 0.9, 1]

    let motion = CAAnimationGroup()
    motion.animations = [position, scale, opacity]
    motion.duration = duration
    motion.timingFunction = CAMediaTimingFunction(controlPoints: 0.65, 0, 0.35, 1)
    return motion
  }
}
