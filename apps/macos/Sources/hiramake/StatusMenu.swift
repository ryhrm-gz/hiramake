import AppKit
import HiramakeCore
import SwiftUI

/// The icon in the menu bar, with the number of threads that wait for the user, and its menu:
///
///     実行中のスレッド: 2 件
///     ───
///     承認待ち
///     ログインを直す — app · fix-login
///     ───
///     hiramake を開く
///     設定…
///     ───
///     hiramake を終了
@MainActor
final class StatusMenu: NSObject, NSMenuDelegate {
  private let onOpen: () -> Void
  private let onOpenSettings: () -> Void
  private let onOpenThread: (String) -> Void
  private let countRunningThreads: () async -> Int?

  private let isDev = Bundle.main.bundleIdentifier == "app.hiramake.dev"
  private let appName = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "hiramake"

  private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
  private let status = NSMenuItem(title: "", action: nil, keyEquivalent: "")
  private lazy var open = NSMenuItem(title: "\(appName) を開く", action: #selector(clickedOpen), keyEquivalent: "")
  private let settings = NSMenuItem(title: "設定…", action: #selector(clickedSettings), keyEquivalent: ",")

  private lazy var quit = NSMenuItem(
    title: "\(appName) を終了", action: #selector(NSApplication.terminate), keyEquivalent: "q")
  private let menu = NSMenu()
  /// Tells where the app is, after the onboarding.
  private var hint: NSPopover?

  /// Whether the server takes requests.
  var isRunning = false {
    didSet {
      open.isEnabled = isRunning
      item.button?.appearsDisabled = !isRunning
    }
  }

  var waiting: [NamedThread] = [] {
    didSet { if waiting != oldValue { showWaiting() } }
  }

  init(
    onOpen: @escaping () -> Void, onOpenSettings: @escaping () -> Void, onOpenThread: @escaping (String) -> Void,
    countRunningThreads: @escaping () async -> Int?
  ) {
    self.onOpen = onOpen
    self.onOpenSettings = onOpenSettings
    self.onOpenThread = onOpenThread
    self.countRunningThreads = countRunningThreads
  }

  func show() {
    menu.autoenablesItems = false
    menu.delegate = self
    status.isEnabled = false
    open.target = self
    settings.target = self
    item.menu = menu
    showWaiting()
  }

  private func showWaiting() {
    let label = waiting.isEmpty ? appName : "\(appName)、承認待ち \(waiting.count) 件"
    let image = menuBarIcon(waiting: !waiting.isEmpty, label: label)
    item.length = waiting.isEmpty ? NSStatusItem.squareLength : NSStatusItem.variableLength
    item.button?.image = image
    item.button?.imagePosition = waiting.isEmpty ? .imageOnly : .imageLeading
    item.button?.title = waiting.isEmpty ? "" : "\(waiting.count)"
    item.button?.setAccessibilityLabel(label)

    let threads = waiting.map(threadItem)
    menu.items =
      [status, .separator()]
      + (threads.isEmpty ? [] : [.sectionHeader(title: "承認待ち")] + threads + [.separator()])
      + [open, settings, .separator(), quit]
  }

  private func menuBarIcon(waiting: Bool, label: String) -> NSImage? {
    let name =
      switch (isDev, waiting) {
      case (false, false): "menubar"
      case (false, true): "menubar-waiting"
      case (true, false): "menubar-dev"
      case (true, true): "menubar-dev-waiting"
      }
    guard let image = Bundle.main.image(forResource: name) else { return nil }
    image.size = NSSize(width: 18, height: 18)
    image.isTemplate = true
    image.accessibilityDescription = label
    return image
  }

  private func threadItem(_ thread: NamedThread) -> NSMenuItem {
    // A title is as long as the first message is.
    let title = thread.title.count > 40 ? "\(thread.title.prefix(40))…" : thread.title
    let item = NSMenuItem(title: "\(title) — \(thread.place)", action: #selector(clickedThread), keyEquivalent: "")
    item.target = self
    item.representedObject = thread.id
    return item
  }

  /// Where the "h" is on the screen, as large as the app's icon would be around it. Nil if there is no room for it in
  /// the menu bar, or that is hidden.
  var iconPlace: NSRect? {
    guard let window = item.button?.window, window.occlusionState.contains(.visible),
      NSScreen.screens.contains(where: { $0.frame.contains(window.frame) })
    else { return nil }
    let side: CGFloat = 20
    return NSRect(x: window.frame.midX - side / 2, y: window.frame.midY - side / 2, width: side, height: side)
  }

  /// Dimmed while the "h" is still on its way there.
  func dimIcon(_ isDimmed: Bool) { item.button?.alphaValue = isDimmed ? 0.35 : 1 }

  /// Points at the icon for a moment.
  func showHint() {
    guard iconPlace != nil, let button = item.button else { return }
    let popover = NSPopover()
    let content = NSHostingController(
      rootView: Text("ウィンドウを閉じても、ここから開けます").padding(.horizontal, 14).padding(.vertical, 10))
    popover.contentViewController = content
    // It would be placed by another size than it gets, far below the icon.
    popover.contentSize = content.view.fittingSize
    popover.behavior = .applicationDefined
    popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
    hint = popover
    Task {
      try? await Task.sleep(for: .seconds(6))
      popover.close()
    }
  }

  func menuWillOpen(_ menu: NSMenu) { hint?.close() }

  func menuNeedsUpdate(_ menu: NSMenu) {
    guard isRunning else {
      status.title = "起動中…"
      return
    }
    status.title = "実行中のスレッドを確認中…"
    Task {
      let count = await countRunningThreads()
      status.title = count.map { "実行中のスレッド: \($0) 件" } ?? "サーバーが応答していません"
    }
  }

  @objc private func clickedOpen() {
    onOpen()
  }

  @objc private func clickedThread(_ item: NSMenuItem) {
    if let threadId = item.representedObject as? String { onOpenThread(threadId) }
  }

  @objc private func clickedSettings() {
    onOpenSettings()
  }
}
