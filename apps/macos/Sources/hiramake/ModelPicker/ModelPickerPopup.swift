import AppKit
import HiramakeCore
import SwiftUI

/// The open menu of a model, in a panel of its own, which goes over the page and past the window's edge. It has the
/// keyboard, and stays until something is picked or another place is clicked.
@MainActor
@Observable
final class ModelPickerPopup {
  private(set) var isOpen = false
  @ObservationIgnored fileprivate weak var anchor: NSView?
  @ObservationIgnored private var panel: ModelPickerPanel?
  @ObservationIgnored private var picking: ModelPicking?
  @ObservationIgnored private var onPick: (ModelMenu.Choice) -> Void = { _ in }
  /// Where the button was as it opened, and the pointer when last looked at.
  @ObservationIgnored private var openedAt: NSPoint?
  @ObservationIgnored private var pointer: NSPoint?
  /// When the press was that took the keyboard from it. On its own button, that must not open it again.
  @ObservationIgnored private var closingEvent: TimeInterval?

  func toggle(_ menu: ModelMenu, onPick: @escaping (ModelMenu.Choice) -> Void) {
    if isOpen { return close() }
    if let closingEvent, closingEvent == NSApp.currentEvent?.timestamp { return }
    guard let anchor, let window = anchor.window, let screen = window.screen else { return }
    self.onPick = onPick
    let button = window.convertToScreen(anchor.convert(anchor.bounds, to: nil))
    let picking = ModelPicking(
      menu, button: button.flipped, window: window.frame.flipped, screen: screen.visibleFrame.flipped)
    let panel = ModelPickerPanel(ModelPickerMenu(picking: picking) { [weak self] in self?.pick($0) })
    panel.onKey = { [weak self] in self?.takes($0) ?? false }
    panel.onResignKey = { [weak self] in self?.lostKeyboard() }
    panel.onFrame = { [weak self] in self?.followPointer() }
    self.picking = picking
    self.panel = panel
    isOpen = true
    place()
    window.addChildWindow(panel, ordered: .above)
    panel.makeKey()
    openedAt = corner
    pointer = nil
    panel.followFrames()
  }

  /// Of the button in its window. It keeps this one as another model makes it wider or narrower.
  private var corner: NSPoint? {
    anchor.map { $0.convert($0.bounds, to: nil) }.map { NSPoint(x: $0.maxX, y: $0.minY) }
  }

  private func place() {
    guard let panel, let picking else { return }
    let frame = picking.layout.area.insetBy(dx: -ModelPickerMenu.margin, dy: -ModelPickerMenu.margin).flipped
    if panel.frame != frame { panel.setFrame(frame, display: true) }
  }

  func update(_ menu: ModelMenu, onPick: @escaping (ModelMenu.Choice) -> Void) {
    self.onPick = onPick
    picking?.update(menu)
    if menu.isFixed { close() } else { place() }
  }

  func close() {
    guard let panel else { return }
    self.panel = nil
    picking = nil
    panel.stopFollowing()
    isOpen = false
    let parent = panel.parent
    let hadKeyboard = panel.isKeyWindow
    parent?.removeChildWindow(panel)
    panel.orderOut(nil)
    if hadKeyboard { parent?.makeKey() }
  }

  /// Another provider leaves its models to pick from. Anything else is the end of it.
  private func pick(_ index: Int) {
    guard let picking else { return }
    let isProvider = picking.section == .provider
    let choice = picking.pick(index)
    if let choice { onPick(choice) }
    if !isProvider || choice == ModelMenu.Choice.none { close() }
  }

  /// The rows open and light up by where the pointer is, by the same places that they are drawn at.
  private func followPointer() {
    guard let picking else { return }
    // The button has moved away from under the menu, as when the settings are scrolled.
    if corner != openedAt { return close() }
    let location = NSEvent.mouseLocation
    // The keys have moved the highlight away from a pointer that rests.
    guard location != pointer || picking.isWaiting else { return }
    pointer = location
    let point = NSRect(origin: location, size: .zero).flipped.origin
    picking.pointer(at: point, time: ProcessInfo.processInfo.systemUptime)
  }

  private func lostKeyboard() {
    // It also loses it by being closed.
    guard isOpen else { return }
    if let event = NSApp.currentEvent, event.type == .leftMouseDown { closingEvent = event.timestamp }
    close()
  }

  private func takes(_ event: NSEvent) -> Bool {
    guard let picking, event.modifierFlags.isDisjoint(with: [.command, .control, .option]) else { return false }
    switch event.specialKey {
    case .upArrow: picking.move(by: -1)
    case .downArrow: picking.move(by: 1)
    case .leftArrow: picking.leave()
    case .rightArrow: picking.enter()
    case .carriageReturn, .enter:
      if let item = picking.item { pick(item) } else { picking.enter() }
    default:
      guard event.keyCode == 53 else { return false }
      close()
    }
    return true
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
private final class ModelPickerPanel: NSPanel {
  /// Answers whether the key is taken.
  var onKey: (NSEvent) -> Bool = { _ in false }
  var onResignKey: () -> Void = {}
  /// Before each frame that the screen shows.
  var onFrame: () -> Void = {}
  private var frames: CADisplayLink?

  init(_ menu: ModelPickerMenu) {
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

private final class MenuHost: NSHostingView<ModelPickerMenu> {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// Tells the popup where the button is, and takes its presses as they begin, as the system's menus do.
struct PopupAnchor: NSViewRepresentable {
  let popup: ModelPickerPopup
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

    override func mouseDown(with event: NSEvent) { onPress?() }
  }
}
