import AppKit
import HiramakeCore
import SwiftUI

/// A popover that is there at once, as the menu of a model is. The system's takes half a second to open and to close,
/// and SwiftUI can only leave out the first.
@MainActor
final class InstantPopover<Content: View>: NSObject, NSPopoverDelegate {
  /// It was closed, by whatever.
  var onClose: () -> Void = {}
  private let popover = NSPopover()
  private let host: NSHostingController<Content>
  private weak var view: NSView?

  /// With another `behavior` than `transient`, what closes it is up to its owner.
  init(_ content: Content, behavior: NSPopover.Behavior = .transient) {
    host = NSHostingController(rootView: content)
    super.init()
    host.sizingOptions = .preferredContentSize
    popover.contentViewController = host
    popover.hasFullSizeContent = true
    popover.behavior = behavior
    popover.animates = false
    popover.delegate = self
  }

  var content: Content {
    get { host.rootView }
    set { host.rootView = newValue }
  }

  var isShown: Bool { popover.isShown }

  /// Opens it at the `edge` of `rect`, which is what opened it, or moves it there.
  func show(at rect: NSRect, of view: NSView, edge: NSRectEdge) {
    self.view = view
    if popover.isShown {
      if popover.positioningRect != rect { popover.positioningRect = rect }
    } else if view.window != nil {
      popover.show(relativeTo: rect, of: view, preferredEdge: edge)
    }
  }

  /// Has what is typed go to it. By itself it leaves the keyboard where it is.
  func takeKeyboard() { host.view.window?.makeKey() }

  /// Gives the keyboard back if it has it.
  func close() {
    let hadKeyboard = host.view.window?.isKeyWindow == true
    popover.close()
    if hadKeyboard { view?.window?.makeKey() }
  }

  /// Whether the event is in it or in what opened it.
  func contains(_ event: NSEvent) -> Bool {
    guard let view, let window = view.window, let own = host.view.window else { return false }
    let point = event.window?.convertPoint(toScreen: event.locationInWindow) ?? event.locationInWindow
    let anchor = window.convertToScreen(view.convert(popover.positioningRect, to: nil))
    return own.frame.contains(point) || anchor.contains(point)
  }

  /// A press on what opened it is left to that, which would otherwise find it closed and open it again.
  func popoverShouldClose(_ popover: NSPopover) -> Bool {
    guard let view, let event = NSApp.currentEvent, event.type == .leftMouseDown, event.window === view.window
    else { return true }
    return !popover.positioningRect.contains(view.convert(event.locationInWindow, from: nil))
  }

  func popoverDidClose(_ notification: Notification) { onClose() }
}

extension View {
  /// An `InstantPopover` at the `edge` of the view. One with something to type in takes the keyboard.
  func instantPopover(
    isPresented: Binding<Bool>, edge: NSRectEdge, takesKeyboard: Bool = false, @ViewBuilder content: () -> some View
  ) -> some View {
    modifier(
      InstantPopoverModifier(isPresented: isPresented, edge: edge, takesKeyboard: takesKeyboard, content: content()))
  }

  /// Over the popover's own glass, as much as in the menu of a model: the card's edge, which it lies across, would
  /// otherwise show through as a line.
  func popoverGround() -> some View { background { Flexoki.bg2.opacity(0.6).ignoresSafeArea() } }
}

private struct InstantPopoverModifier<PopoverContent: View>: ViewModifier {
  @Environment(Preferences.self) private var preferences: Preferences?
  @Binding var isPresented: Bool
  let edge: NSRectEdge
  let takesKeyboard: Bool
  let content: PopoverContent

  func body(content base: Content) -> some View {
    base.background(
      InstantPopoverAnchor(
        isPresented: $isPresented, edge: edge, takesKeyboard: takesKeyboard,
        content: content.environment(preferences)))
  }
}

private struct InstantPopoverAnchor<Content: View>: NSViewRepresentable {
  @Binding var isPresented: Bool
  let edge: NSRectEdge
  let takesKeyboard: Bool
  let content: Content

  func makeCoordinator() -> InstantPopover<Content> { InstantPopover(content) }

  func makeNSView(context: Context) -> AnchorView { AnchorView() }

  func updateNSView(_ anchor: AnchorView, context: Context) {
    let popover = context.coordinator
    anchor.onPlace = { [weak anchor] in
      guard let anchor, isPresented, !popover.isShown else { return }
      popover.show(at: anchor.bounds, of: anchor, edge: edge)
      if takesKeyboard { popover.takeKeyboard() }
    }
    popover.onClose = { isPresented = false }
    popover.content = content
    if isPresented {
      let isNew = !popover.isShown
      popover.show(at: anchor.bounds, of: anchor, edge: edge)
      if isNew && takesKeyboard { popover.takeKeyboard() }
    } else if popover.isShown {
      popover.close()
    }
  }

  static func dismantleNSView(_ anchor: AnchorView, coordinator: InstantPopover<Content>) { coordinator.close() }
}

/// Tells once it has its place in a window. Before that there is nowhere to open a popover at, as when a button of the
/// toolbar is shown only for it.
private final class AnchorView: NSView {
  var onPlace: () -> Void = {}

  override func layout() {
    super.layout()
    // Not while the window is being laid out.
    if window != nil, !bounds.isEmpty { Task { onPlace() } }
  }
}
