import AppKit
import HiramakeCore
import HiramakeMac
import SwiftUI

/// The window's toolbar: the sidebar's button above the sidebar, the tabs, and at the end the button for the repository's
/// run commands.
@MainActor
final class WindowToolbar: NSObject, NSToolbarDelegate {
  private let frame: WindowFrame
  private let preferences: Preferences
  private let updatesPill: UpdatesPill
  private let updatesHost: UpdatesHost
  private let host: ToolbarHost
  private let runMenu = ListMenu()
  private let updates = NSToolbarItem(itemIdentifier: .updates)
  private let tabs = NSToolbarItem(itemIdentifier: .tabs)
  private let run = NSToolbarItem(itemIdentifier: .run)
  private static let iconSize = 18.0

  init(
    frame: WindowFrame, settings: SettingsStore, updates app: AppUpdateModel, preferences: Preferences, drag: TabDrag
  ) {
    self.frame = frame
    self.preferences = preferences
    let pill = UpdatesPill(app: app, clis: CliUpdateToolbarModel(store: settings))
    updatesPill = pill
    updatesHost = UpdatesHost(pill: pill, preferences: preferences)
    let view = ToolbarHost(frame: frame, preferences: preferences, runMenu: runMenu, drag: drag)
    host = view
    super.init()
    updatesHost.translatesAutoresizingMaskIntoConstraints = false
    NSLayoutConstraint.activate([updatesHost.heightAnchor.constraint(equalToConstant: 36)])
    updates.view = updatesHost
    updates.isBordered = false
    updates.isHidden = !pill.isVisible
    updates.visibilityPriority = .high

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

    run.isBordered = true
    run.target = self
    run.action = #selector(toggleRun)
    Task { [weak self] in
      for await isVisible in Observations({ pill.isVisible }) {
        guard let self else { return }
        // What changes in it while it is hidden is drawn, and so measured, only now. The toolbar would keep the room it
        // had before.
        if isVisible { updatesHost.layoutSubtreeIfNeeded() }
        updates.isHidden = !isVisible
      }
    }
    Task { [weak self] in
      for await (state, shortcuts, language) in Observations({
        (frame.toolbarButtons, preferences.shortcuts, preferences.language)
      }) {
        self?.update(state, shortcuts, language)
      }
    }
  }

  func setLanguage(_ language: AppLanguage) {
    update(frame.toolbarButtons, preferences.shortcuts, language)
  }

  func showUpdates() { updatesPill.isOpen = true }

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

  private func update(_ state: ToolbarButtonsState?, _ shortcuts: Shortcuts, _ language: AppLanguage) {
    let s = language.strings.toolbar
    let runs = state?.runs ?? []
    run.isHidden = runs.isEmpty
    if runs.count == 1 {
      let label = runs[0].running ? s.stopRun(name: runs[0].name) : s.startRun(name: runs[0].name)
      set(run, label, icon: runs[0].running ? .stop : .play)
    } else {
      let isRunning = runs.contains(where: \.running)
      set(run, isRunning ? s.runCommandsRunning : s.runCommands, icon: .play)
      if isRunning { run.image = run.image?.markedAsRunning }
    }
    run.toolTip = shortcuts.tip(run.label, .toggleRun, in: language)
  }

  private func set(_ item: NSToolbarItem, _ label: String, icon: PageIcon) {
    item.label = label
    item.image = icon.nsImage(size: Self.iconSize, label: label)
  }

  /// Starts or stops the only run command there is, or opens a menu to pick from.
  @objc func toggleRun() {
    if let action = frame.action(for: .toggleRun) { return frame.perform(action) }
    if frame.toolbarButtons?.runs.isEmpty == false { runMenu.toggle(frame.runActions(in: preferences.language)) }
  }

  func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
    [.toggleSidebar, .updates, .sidebarTrackingSeparator, .tabs, .run]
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
    [updates, tabs, run].first { $0.itemIdentifier == identifier }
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
  fileprivate static let updates = Self("updates")
  fileprivate static let tabs = Self("tabs")
  fileprivate static let run = Self("run")
}

private final class UpdatesHost: NSHostingView<UpdatesButton> {
  init(pill: UpdatesPill, preferences: Preferences) {
    super.init(rootView: UpdatesButton(pill: pill, preferences: preferences))
    sizingOptions = .intrinsicContentSize
    safeAreaRegions = []
  }

  @available(*, unavailable)
  required init(rootView: UpdatesButton) { fatalError() }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  override var mouseDownCanMoveWindow: Bool { false }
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

  init(frame: WindowFrame, preferences: Preferences, runMenu: ListMenu, drag: TabDrag) {
    room = ToolbarRoom()
    let space = HostSpace()
    super.init(
      rootView: ToolbarView(
        frame: frame, preferences: preferences, room: room, runMenu: runMenu, drag: drag, space: space))
    space.view = self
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
