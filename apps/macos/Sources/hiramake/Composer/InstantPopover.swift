import AppKit
import SwiftUI

extension View {
  /// A popover that is there at once, as the menu of a model is. The system's takes half a second to open and to close,
  /// and SwiftUI can only leave out the first.
  func instantPopover(
    isPresented: Binding<Bool>, edge: NSRectEdge, @ViewBuilder content: () -> some View
  ) -> some View {
    background(InstantPopover(isPresented: isPresented, edge: edge, content: content()))
  }
}

private struct InstantPopover<Content: View>: NSViewRepresentable {
  @Binding var isPresented: Bool
  let edge: NSRectEdge
  let content: Content

  func makeCoordinator() -> Coordinator { Coordinator(content) }

  func makeNSView(context: Context) -> NSView { NSView() }

  func updateNSView(_ anchor: NSView, context: Context) {
    let popover = context.coordinator.popover
    context.coordinator.anchor = anchor
    context.coordinator.onClose = { isPresented = false }
    context.coordinator.host.rootView = content
    if isPresented, !popover.isShown, anchor.window != nil {
      popover.show(relativeTo: anchor.bounds, of: anchor, preferredEdge: edge)
    } else if !isPresented, popover.isShown {
      popover.close()
    }
  }

  static func dismantleNSView(_ anchor: NSView, coordinator: Coordinator) { coordinator.popover.close() }

  @MainActor
  final class Coordinator: NSObject, NSPopoverDelegate {
    let popover = NSPopover()
    let host: NSHostingController<Content>
    weak var anchor: NSView?
    var onClose: () -> Void = {}

    init(_ content: Content) {
      host = NSHostingController(rootView: content)
      super.init()
      host.sizingOptions = .preferredContentSize
      popover.contentViewController = host
      popover.hasFullSizeContent = true
      popover.behavior = .transient
      popover.animates = false
      popover.delegate = self
    }

    /// A press on what opened it is left to that, which would otherwise find it closed and open it again.
    func popoverShouldClose(_ popover: NSPopover) -> Bool {
      guard let anchor, let event = NSApp.currentEvent, event.type == .leftMouseDown, event.window === anchor.window
      else { return true }
      return !anchor.bounds.contains(anchor.convert(event.locationInWindow, from: nil))
    }

    func popoverDidClose(_ notification: Notification) { onClose() }
  }
}
