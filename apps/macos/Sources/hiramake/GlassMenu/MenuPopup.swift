import AppKit
import SwiftUI

/// Shows a menu that the app draws itself, in a panel of its own, which goes over the page and past the window's edge.
/// It has the keyboard, and stays until it is closed or another place is clicked. `PopupAnchor` is its button.
@MainActor
@Observable
final class MenuPopup {
  /// What a menu is laid out by, on the screen with y going down.
  struct Place {
    let button: CGRect
    /// Of the button, or the one that this is a dialog of.
    let window: CGRect
    let screen: CGRect
    /// Only for a menu that opens at the pointer.
    var pointer: CGPoint?
  }

  /// Around the cards, for their shadows.
  static let margin = 24.0

  private(set) var isOpen = false
  /// It was closed, by whatever.
  @ObservationIgnored var onClose: () -> Void = {}
  /// Its button, or what stands for that.
  @ObservationIgnored weak var anchor: NSView?
  @ObservationIgnored private var panel: MenuPanel?
  /// Where the button was as it opened, and the pointer when last looked at.
  @ObservationIgnored private var openedAt: [NSPoint] = []
  @ObservationIgnored private var pointer: NSPoint?
  /// Tells of the clicks that leave the panel the keyboard.
  @ObservationIgnored private var clicks: Any?
  /// The press that took the keyboard from it. On its own button, that must not open it again.
  @ObservationIgnored private var closingPress: NSEvent?

  /// For a press on the button: closes the menu if it is open, and otherwise answers where it can be opened.
  func toggled() -> Place? {
    if isOpen {
      close()
      return nil
    }
    defer { closingPress = nil }
    if let closingPress, let event = NSApp.currentEvent, event.belongs(to: closingPress) { return nil }
    return place
  }

  /// For a secondary click at `point` on the screen: where the menu can be opened, also if it already is somewhere else.
  func moved(to point: NSPoint) -> Place? {
    close()
    var place = place
    place?.pointer = NSRect(origin: point, size: .zero).flipped.origin
    return place
  }

  private var place: Place? {
    guard let anchor, let window = anchor.window, let screen = window.screen else { return nil }
    return Place(
      button: window.convertToScreen(anchor.convert(anchor.bounds, to: nil)).flipped,
      window: (window.sheetParent ?? window).frame.flipped, screen: screen.visibleFrame.flipped)
  }

  /// `area` is what the cards can take. `onKey` answers whether the key is taken. `onPointer` gets the pointer's place
  /// before each frame, and whether it has moved.
  func open(
    _ menu: some View, area: CGRect, onKey: @escaping (NSEvent) -> Bool, onPointer: @escaping (CGPoint, Bool) -> Void
  ) {
    guard let window = anchor?.window else { return }
    let panel = MenuPanel(menu)
    panel.onKey = onKey
    panel.onResignKey = { [weak self] in self?.lostKeyboard() }
    panel.onFrame = { [weak self] in self?.followPointer(onPointer) }
    self.panel = panel
    isOpen = true
    place(area)
    window.addChildWindow(panel, ordered: .above)
    panel.makeKey()
    openedAt = corners
    pointer = nil
    panel.followFrames()
    clicks = NSEvent.addLocalMonitorForEvents(matching: [.rightMouseDown, .otherMouseDown]) { [weak self] event in
      if let self, event.window !== self.panel { self.close() }
      return event
    }
  }

  /// The lower ones of the button in its window. It keeps one of them as another label makes it wider or narrower.
  private var corners: [NSPoint] {
    guard let place = anchor.map({ $0.convert($0.bounds, to: nil) }) else { return [] }
    return [NSPoint(x: place.minX, y: place.minY), NSPoint(x: place.maxX, y: place.minY)]
  }

  func place(_ area: CGRect) {
    guard let panel else { return }
    let frame = area.insetBy(dx: -Self.margin, dy: -Self.margin).flipped
    if panel.frame != frame { panel.setFrame(frame, display: true) }
  }

  func close() {
    guard let panel else { return }
    self.panel = nil
    if let clicks { NSEvent.removeMonitor(clicks) }
    clicks = nil
    panel.stopFollowing()
    isOpen = false
    let parent = panel.parent
    let hadKeyboard = panel.isKeyWindow
    parent?.removeChildWindow(panel)
    panel.orderOut(nil)
    if hadKeyboard { parent?.makeKey() }
    onClose()
  }

  private func followPointer(_ onPointer: (CGPoint, Bool) -> Void) {
    // The button has moved away from under the menu, as when the settings are scrolled. Glass only grows a little under a
    // press.
    guard zip(corners, openedAt).contains(where: { hypot($0.x - $1.x, $0.y - $1.y) < 6 }) else { return close() }
    let location = NSEvent.mouseLocation
    let hasMoved = location != pointer
    pointer = location
    onPointer(NSRect(origin: location, size: .zero).flipped.origin, hasMoved)
  }

  private func lostKeyboard() {
    // It also loses it by being closed.
    guard isOpen else { return }
    if let event = NSApp.currentEvent, event.type == .leftMouseDown { closingPress = event }
    close()
  }
}

/// What a key does in a menu, in all of them the same.
enum MenuKey {
  case up, down, left, right, pick, close

  init?(_ event: NSEvent) {
    guard event.modifierFlags.isDisjoint(with: [.command, .control, .option]) else { return nil }
    switch event.specialKey {
    case .upArrow: self = .up
    case .downArrow: self = .down
    case .leftArrow: self = .left
    case .rightArrow: self = .right
    case .carriageReturn, .enter: self = .pick
    default:
      guard event.keyCode == 53 else { return nil }
      self = .close
    }
  }
}

extension NSRect {
  /// From the screens' coordinates, where y goes up, to those where it goes down, and back.
  @MainActor fileprivate var flipped: NSRect {
    let height = NSScreen.screens.first?.frame.maxY ?? 0
    return NSRect(x: minX, y: height - maxY, width: width, height: self.height)
  }
}

/// As large as the cards can get. What they leave free is clear, and lets clicks through.
private final class MenuPanel: NSPanel {
  var onKey: (NSEvent) -> Bool = { _ in false }
  var onResignKey: () -> Void = {}
  /// Before each frame that the screen shows.
  var onFrame: () -> Void = {}
  private var frames: CADisplayLink?

  init<Menu: View>(_ menu: Menu) {
    super.init(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    isOpaque = false
    backgroundColor = .clear
    hasShadow = false
    isReleasedWhenClosed = false
    animationBehavior = .none
    let view = MenuHost(rootView: menu)
    view.sizingOptions = []
    contentView = view
  }

  override var canBecomeKey: Bool { true }

  /// Stays where it is put. The system would move it down to have all of it below the menu bar, also what is only room
  /// for a shadow, and so over its button.
  override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }

  func followFrames() {
    frames = displayLink(target: self, selector: #selector(showsFrame))
    frames?.add(to: .main, forMode: .common)
  }

  /// The link keeps the panel until then.
  func stopFollowing() {
    frames?.invalidate()
    frames = nil
  }

  @objc private func showsFrame() { onFrame() }

  override func keyDown(with event: NSEvent) {
    if !onKey(event) { super.keyDown(with: event) }
  }

  override func resignKey() {
    super.resignKey()
    onResignKey()
  }
}

private final class MenuHost<Menu: View>: NSHostingView<Menu> {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// Tells the popup where the button is, and takes its presses as they begin, as the system's menus do.
struct PopupAnchor: NSViewRepresentable {
  let popup: MenuPopup
  let onPress: () -> Void

  func makeNSView(context: Context) -> PressView {
    let view = PressView()
    popup.anchor = view
    return view
  }

  func updateNSView(_ view: PressView, context: Context) {
    view.onPress = context.environment.isEnabled ? onPress : nil
  }

  final class PressView: NSView {
    var onPress: (() -> Void)?

    /// Or a press in the toolbar would drag the window.
    override var mouseDownCanMoveWindow: Bool { false }

    override func mouseDown(with event: NSEvent) { onPress?() }
  }
}

/// Tells the popup what its menu is for, and takes the secondary clicks on it. All else goes to what is below.
struct ContextAnchor: NSViewRepresentable {
  let popup: MenuPopup
  /// Gets the place of the click on the screen.
  let onClick: (NSPoint) -> Void

  func makeNSView(context: Context) -> ClickView {
    let view = ClickView()
    popup.anchor = view
    return view
  }

  func updateNSView(_ view: ClickView, context: Context) { view.onClick = onClick }

  final class ClickView: NSView {
    var onClick: (NSPoint) -> Void = { _ in }

    override func hitTest(_ point: NSPoint) -> NSView? {
      guard let event = NSApp.currentEvent, event.isSecondaryClick else { return nil }
      return super.hitTest(point)
    }

    override func rightMouseDown(with event: NSEvent) { clicked(event) }

    /// With the control key.
    override func mouseDown(with event: NSEvent) { clicked(event) }

    private func clicked(_ event: NSEvent) {
      if let window { onClick(window.convertPoint(toScreen: event.locationInWindow)) }
    }
  }
}

extension NSEvent {
  /// Whether it is the `press` itself, or its end, with which the system's own buttons act.
  fileprivate func belongs(to press: NSEvent) -> Bool {
    timestamp == press.timestamp || type == .leftMouseUp && eventNumber == press.eventNumber
  }

  fileprivate var isSecondaryClick: Bool {
    type == .rightMouseDown || type == .leftMouseDown && modifierFlags.contains(.control)
  }
}
