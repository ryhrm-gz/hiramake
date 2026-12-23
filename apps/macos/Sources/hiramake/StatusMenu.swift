import AppKit

/// The icon in the menu bar and its menu:
///
///     実行中のスレッド: 2 件
///     ───
///     hiramake を開く
///     ───
///     hiramake を終了
@MainActor
final class StatusMenu: NSObject, NSMenuDelegate {
  private let onOpen: () -> Void
  private let countRunningThreads: () async -> Int?

  private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
  private let status = NSMenuItem(title: "", action: nil, keyEquivalent: "")
  private let open = NSMenuItem(title: "hiramake を開く", action: #selector(clickedOpen), keyEquivalent: "")

  /// Whether the server takes requests.
  var isRunning = false {
    didSet {
      open.isEnabled = isRunning
      item.button?.appearsDisabled = !isRunning
    }
  }

  init(onOpen: @escaping () -> Void, countRunningThreads: @escaping () async -> Int?) {
    self.onOpen = onOpen
    self.countRunningThreads = countRunningThreads
  }

  func show() {
    let image = NSImage(systemSymbolName: "terminal", accessibilityDescription: "hiramake")
    image?.isTemplate = true
    item.button?.image = image

    let menu = NSMenu()
    menu.autoenablesItems = false
    menu.delegate = self
    status.isEnabled = false
    open.target = self
    let quit = NSMenuItem(title: "hiramake を終了", action: #selector(NSApplication.terminate), keyEquivalent: "q")
    menu.items = [status, .separator(), open, .separator(), quit]
    item.menu = menu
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
}
