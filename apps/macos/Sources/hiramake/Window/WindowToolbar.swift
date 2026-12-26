import AppKit
import HiramakeCore
import SwiftUI

/// The window's toolbar: the sidebar's button above the sidebar, the tabs, and the side panel's buttons at the end.
@MainActor
final class WindowToolbar: NSObject, NSToolbarDelegate {
  private let frame: WindowFrame
  private let host: ToolbarHost
  private let tabs = NSToolbarItem(itemIdentifier: .tabs)
  private let panelSize = NSToolbarItem(itemIdentifier: .panelSize)
  private let panel = NSToolbarItem(itemIdentifier: .panel)
  private static let iconSize = 18.0

  init(frame: WindowFrame, preferences: Preferences) {
    self.frame = frame
    let view = ToolbarHost(frame: frame, preferences: preferences)
    host = view
    super.init()
    view.translatesAutoresizingMaskIntoConstraints = false
    // As wide as there is room for.
    let widest = view.widthAnchor.constraint(equalToConstant: 10000)
    widest.priority = .init(100)
    NSLayoutConstraint.activate([
      view.widthAnchor.constraint(greaterThanOrEqualToConstant: 200), widest,
      view.heightAnchor.constraint(equalToConstant: 36),
    ])
    tabs.view = view
    tabs.isBordered = false
    tabs.visibilityPriority = .high

    for (item, action) in [(panelSize, #selector(toggleFullPanel)), (panel, #selector(togglePanel))] {
      item.isBordered = true
      item.target = self
      item.action = action
    }
    Task { [weak self] in
      for await (state, shortcuts) in Observations({ (frame.panelButtons, preferences.shortcuts) }) {
        self?.update(state, shortcuts)
      }
    }
  }

  func install(in window: NSWindow) {
    host.mainWindow = window
    let toolbar = NSToolbar(identifier: "main")
    toolbar.delegate = self
    toolbar.displayMode = .iconOnly
    toolbar.allowsUserCustomization = false
    window.toolbar = toolbar
    window.toolbarStyle = .unified
    window.titleVisibility = .hidden
    // Behind it is the page.
    window.titlebarAppearsTransparent = true
  }

  private func update(_ state: PanelButtonsState?, _ shortcuts: Shortcuts) {
    // While the panel is full, its size is what there is to change.
    panelSize.isHidden = state?.open != true
    panel.isHidden = state == nil || state?.full == true
    set(
      panelSize, state?.full == true ? "元のサイズに戻す" : "全体に広げる",
      icon: state?.full == true ? .minimize : .maximize)
    let isRunning = state?.terminalRunning == true
    set(panel, isRunning ? "サイドパネル（ターミナル実行中）" : "サイドパネル", icon: .panelRight)
    if isRunning { panel.image = panel.image?.markedAsRunning }
    panelSize.toolTip = shortcuts.tip(panelSize.label, .toggleFullPanel)
    panel.toolTip = shortcuts.tip(panel.label, .togglePanel)
  }

  private func set(_ item: NSToolbarItem, _ label: String, icon: PageIcon) {
    item.label = label
    item.image = icon.nsImage(size: Self.iconSize, label: label)
  }

  @objc private func togglePanel() { frame.perform(.togglePanel) }

  @objc private func toggleFullPanel() { frame.perform(.toggleFullPanel) }

  func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
    [.toggleSidebar, .sidebarTrackingSeparator, .tabs, .panelSize, .panel]
  }

  func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
    toolbarDefaultItemIdentifiers(toolbar)
  }

  /// The sidebar's button is the system's, in its own place, but for its icon.
  func toolbarWillAddItem(_ notification: Notification) {
    guard let item = notification.userInfo?["item"] as? NSToolbarItem, item.itemIdentifier == .toggleSidebar else { return }
    item.image = PageIcon.panelLeft.nsImage(size: Self.iconSize, label: item.label)
  }

  func toolbar(
    _ toolbar: NSToolbar, itemForItemIdentifier identifier: NSToolbarItem.Identifier,
    willBeInsertedIntoToolbar flag: Bool
  ) -> NSToolbarItem? {
    [tabs, panelSize, panel].first { $0.itemIdentifier == identifier }
  }
}

extension NSImage {
  /// With a green dot at its corner. The system's own badge is always red, as for something that went wrong.
  fileprivate var markedAsRunning: NSImage {
    let dot = 6.0
    let size = NSSize(width: self.size.width + dot, height: self.size.height + dot)
    let marked = NSImage(size: size, flipped: false) { bounds in
      let place = bounds.insetBy(dx: dot / 2, dy: dot / 2)
      self.draw(in: place)
      NSColor.labelColor.set()
      place.fill(using: .sourceAtop)
      NSColor(Flexoki.gr).setFill()
      NSBezierPath(ovalIn: NSRect(x: bounds.maxX - dot, y: bounds.maxY - dot, width: dot, height: dot)).fill()
      return true
    }
    // The dot hangs over the icon's edge, and the button stays as large as without it.
    marked.alignmentRect = NSRect(x: dot / 2, y: dot / 2, width: self.size.width, height: self.size.height)
    marked.accessibilityDescription = accessibilityDescription
    return marked
  }
}

extension NSToolbarItem.Identifier {
  fileprivate static let tabs = Self("tabs")
  fileprivate static let panelSize = Self("panelSize")
  fileprivate static let panel = Self("panel")
}

/// Where the toolbar's view is in the window, which SwiftUI does not know.
@MainActor
@Observable
final class ToolbarRoom {
  fileprivate(set) var windowWidth = 0.0
  /// From the view's end to the window's.
  fileprivate(set) var trailing = 0.0
}

private final class ToolbarHost: NSHostingView<ToolbarView> {
  private let room: ToolbarRoom
  weak var mainWindow: NSWindow?
  /// Only in full screen, where the toolbar is in a window of its own.
  private var fullScreenBar: FullScreenBar?

  init(frame: WindowFrame, preferences: Preferences) {
    room = ToolbarRoom()
    super.init(rootView: ToolbarView(frame: frame, preferences: preferences, room: room))
    sizingOptions = []
    safeAreaRegions = []
  }

  @available(*, unavailable)
  required init(rootView: ToolbarView) { fatalError() }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  /// Or dragging a tab would drag the window.
  override var mouseDownCanMoveWindow: Bool { false }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    fullScreenBar = nil
    if let window, let mainWindow, window !== mainWindow { fullScreenBar = FullScreenBar(bar: window, over: mainWindow) }
  }

  override func layout() {
    super.layout()
    guard let window else { return }
    fullScreenBar?.update()
    let trailing = window.frame.width - convert(bounds, to: nil).maxX
    if room.windowWidth != window.frame.width { room.windowWidth = window.frame.width }
    if room.trailing != trailing { room.trailing = trailing }
  }
}
