import AppKit
import HiramakeCore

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

  private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
  private let status = NSMenuItem(title: "", action: nil, keyEquivalent: "")
  private let open = NSMenuItem(title: "hiramake を開く", action: #selector(clickedOpen), keyEquivalent: "")
  private let settings = NSMenuItem(title: "設定…", action: #selector(clickedSettings), keyEquivalent: ",")

  private let quit = NSMenuItem(
    title: "hiramake を終了", action: #selector(NSApplication.terminate), keyEquivalent: "q")
  private let menu = NSMenu()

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
    let label = waiting.isEmpty ? "hiramake" : "hiramake、承認待ち \(waiting.count) 件"
    let image = NSImage(
      systemSymbolName: waiting.isEmpty ? "terminal" : "terminal.fill", accessibilityDescription: label)
    image?.isTemplate = true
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

  private func threadItem(_ thread: NamedThread) -> NSMenuItem {
    // A title is as long as the first message is.
    let title = thread.title.count > 40 ? "\(thread.title.prefix(40))…" : thread.title
    let item = NSMenuItem(title: "\(title) — \(thread.place)", action: #selector(clickedThread), keyEquivalent: "")
    item.target = self
    item.representedObject = thread.id
    return item
  }

  func menuNeedsUpdate(_ menu: NSMenu) {
    guard isRunning else {
      status.title = "起動中…"
      return
    }
    status.title = "実行中のスレッド: …"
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
