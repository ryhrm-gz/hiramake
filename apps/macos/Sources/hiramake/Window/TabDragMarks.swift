import AppKit
import HiramakeCore
import SwiftUI

/// Lies over the whole page and over all that is on it, as the composers, with what shows a tab on its way to another
/// pane (`TabDrag`). It is never in the pointer's way.
final class TabDragMarksHost: NSHostingView<TabDragMarks> {
  init(drag: TabDrag) {
    super.init(rootView: TabDragMarks(drag: drag))
    sizingOptions = []
  }

  @available(*, unavailable)
  required init(rootView: TabDragMarks) { fatalError() }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

/// The place a dragged tab would land at, and the tab at the pointer.
struct TabDragMarks: View {
  let drag: TabDrag

  var body: some View {
    GeometryReader { _ in
      if let drop = drag.drop { DropMark(frame: drop.frame) }
      if let dragged = drag.dragged {
        TabGhost(item: dragged.item).offset(x: dragged.pointer.x + 12, y: dragged.pointer.y + 14)
      }
    }
    // As the page, which goes on under the toolbar and the sidebar.
    .ignoresSafeArea()
    .animation(.smooth(duration: 0.15), value: drag.drop)
  }
}

/// Where a dragged tab would land: what of the page it would take.
private struct DropMark: View {
  let frame: CGRect

  var body: some View {
    RoundedRectangle(cornerRadius: 12)
      .fill(Flexoki.cy.opacity(0.14))
      .strokeBorder(Flexoki.cy, lineWidth: 2)
      .frame(width: max(frame.width - 8, 0), height: max(frame.height - 8, 0))
      .offset(x: frame.minX + 4, y: frame.minY + 4)
      .accessibilityHidden(true)
  }
}
