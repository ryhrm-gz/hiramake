import AppKit
import HiramakeCore
import SwiftUI

/// Lies over the whole page, with the tabs of the panes that do not begin at its top, each in the room its pane keeps
/// for them (`PaneView.ts`). It is in the way only where those tabs are.
final class PaneBarsHost: NSHostingView<PaneBars> {
  private let parts: WindowFrame

  init(frame: WindowFrame, preferences: Preferences, drag: TabDrag) {
    parts = frame
    let space = HostSpace()
    super.init(rootView: PaneBars(frame: frame, preferences: preferences, drag: drag, space: space))
    space.view = self
    sizingOptions = []
  }

  @available(*, unavailable)
  required init(rootView: PaneBars) { fatalError() }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  override func hitTest(_ point: NSPoint) -> NSView? {
    let place = convert(point, from: superview)
    return parts.lowerPanes.contains { $0.head.contains(place) } ? super.hitTest(point) : nil
  }
}

extension WindowFrame {
  /// The panes whose tabs are at their own top, each with the room it keeps for them.
  fileprivate var lowerPanes: [(pane: Pane, head: CGRect)] {
    panes.compactMap { pane in
      guard !pane.state.top, let place = panePlaces[pane.id]?.frame else { return nil }
      return (pane, place.divided(atDistance: min(PaneState.headHeight, place.height), from: .minYEdge).slice)
    }
  }
}

struct PaneBars: View {
  let frame: WindowFrame
  let preferences: Preferences
  let drag: TabDrag
  let space: HostSpace

  var body: some View {
    GeometryReader { _ in
      ForEach(frame.lowerPanes, id: \.pane.id) { pane, head in
        PaneTabs(frame: frame, shortcuts: preferences.shortcuts, pane: pane, drag: drag)
          .frame(width: max(head.width - 16, 0))
          .offset(x: head.minX + 8, y: head.minY + (head.height - 36) / 2)
      }
    }
    // As the page, which goes on under the toolbar and the sidebar.
    .ignoresSafeArea()
    .environment(space)
    .environment(preferences)
  }
}
