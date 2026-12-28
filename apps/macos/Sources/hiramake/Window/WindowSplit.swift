import AppKit
import HiramakeCore
import SwiftUI

/// The sidebar and the page, which goes on under it: the page is always as wide as the window, and is told what the
/// sidebar and the toolbar cover of it. The tabs of the lower panes, the composers and the marks of a dragged tab lie
/// over all of it, in that order.
final class WindowSplit: NSSplitViewController {
  /// The sidebar's width, 0 while it is closed, and the seconds it takes to get there.
  private let onSidebarWidth: (Double, Double) -> Void
  private let sidebar: NSSplitViewItem
  /// Its width when it was last open.
  private var openWidth = 260.0
  /// The system has no width kept, as at the first start, and would make the sidebar as narrow as it gets.
  private var hasNoKeptWidth = UserDefaults.standard.object(forKey: "NSSplitView Subview Frames main") == nil
  /// The slides on their way. A new one takes over from the one before, which still ends.
  private var slides = 0

  init(
    sidebar view: some View, page: NSView, over: [NSView], onSidebarWidth: @escaping (Double, Double) -> Void,
    onToolbarHeight: @escaping (Double) -> Void
  ) {
    self.onSidebarWidth = onSidebarWidth
    let edge = SidebarEdge()
    let list = NSHostingController(rootView: view.overlay(alignment: .trailing) { SidebarEdgeLine(edge: edge) })
    list.sizingOptions = []
    sidebar = NSSplitViewItem(sidebarWithViewController: list)
    sidebar.minimumThickness = 220
    sidebar.maximumThickness = SidebarState.maxWidth
    let content = NSViewController()
    content.view = ContentView(onToolbarHeight: onToolbarHeight)
    for view in [page] + over {
      view.translatesAutoresizingMaskIntoConstraints = false
      content.view.addSubview(view)
      NSLayoutConstraint.activate([
        view.topAnchor.constraint(equalTo: content.view.topAnchor),
        view.bottomAnchor.constraint(equalTo: content.view.bottomAnchor),
        view.leadingAnchor.constraint(equalTo: content.view.leadingAnchor),
        view.trailingAnchor.constraint(equalTo: content.view.trailingAnchor),
      ])
    }
    let main = NSSplitViewItem(viewController: content)
    main.automaticallyAdjustsSafeAreaInsets = true
    super.init(nibName: nil, bundle: nil)
    splitView = EdgeSplitView(edge: edge)
    addSplitViewItem(sidebar)
    addSplitViewItem(main)
    // The system keeps the width by it, and whether the sidebar is open.
    splitView.autosaveName = "main"
  }

  override func viewWillAppear() {
    super.viewWillAppear()
    guard hasNoKeptWidth else { return }
    // The window appears again each time it is opened, with the width the user has given it.
    hasNoKeptWidth = false
    view.layoutSubtreeIfNeeded()
    splitView.setPosition(260, ofDividerAt: 0)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  /// As the system does it, but in a time and on a curve that the page can follow (`duration-(--sidebar-duration)`).
  override func toggleSidebar(_ sender: Any?) {
    let opens = sidebar.isCollapsed
    let reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    let seconds = reduceMotion ? 0 : opens ? 0.4 : 0.35
    slides += 1
    onSidebarWidth(opens ? openWidth : 0, seconds)
    NSAnimationContext.runAnimationGroup { context in
      context.duration = seconds
      context.timingFunction = CAMediaTimingFunction(controlPoints: 0.22, 1, 0.36, 1)
      sidebar.animator().isCollapsed = !opens
    } completionHandler: {
      MainActor.assumeIsolated {
        self.slides -= 1
        self.reportWidth()
      }
    }
  }

  override func splitViewDidResizeSubviews(_ notification: Notification) {
    super.splitViewDidResizeSubviews(notification)
    reportWidth()
  }

  private func reportWidth() {
    guard slides == 0 else { return }
    // Up to the divider. The sidebar's own view follows only later, without a word, as when the kept width comes back.
    let width = sidebar.isCollapsed ? 0 : splitView.arrangedSubviews.first?.frame.width ?? 0
    if width > 0 { openWidth = width }
    onSidebarWidth(width, 0)
  }
}

/// Whether the sidebar's edge is being dragged.
@MainActor @Observable
private final class SidebarEdge {
  var isDragged = false
}

/// The line between the sidebar and the page, cyan while it is dragged, as those between the panes (`PaneEdge.ts`). Not
/// under the pointer already, or it would flash whenever that passes.
private struct SidebarEdgeLine: View {
  let edge: SidebarEdge

  var body: some View {
    Rectangle()
      .fill(edge.isDragged ? Flexoki.cy : Flexoki.ui)
      .frame(width: edge.isDragged ? 2 : 1)
      .ignoresSafeArea()
      .allowsHitTesting(false)
  }
}

/// Tells while the sidebar's edge is dragged.
private final class EdgeSplitView: NSSplitView {
  private let edge: SidebarEdge

  init(edge: SidebarEdge) {
    self.edge = edge
    super.init(frame: .zero)
    isVertical = true
    dividerStyle = .thin
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  /// The system's returns only once the drag has ended.
  override func mouseDown(with event: NSEvent) {
    edge.isDragged = true
    super.mouseDown(with: event)
    edge.isDragged = false
  }
}

/// Tells how much of its top the toolbar covers.
private final class ContentView: NSView {
  private let onToolbarHeight: (Double) -> Void

  init(onToolbarHeight: @escaping (Double) -> Void) {
    self.onToolbarHeight = onToolbarHeight
    super.init(frame: .zero)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  override func layout() {
    super.layout()
    onToolbarHeight(safeAreaInsets.top)
  }
}
