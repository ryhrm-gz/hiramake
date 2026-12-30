import AppKit
import HiramakeCore
import HiramakeMac
import SwiftUI

/// The window of the first settings. It is native, so it is there at once, while the server and the page still start.
@MainActor
final class OnboardingWindow: NSObject {
  /// The user has closed it before its end.
  private let onClose: () -> Void
  private let store: SettingsStore
  private let preferences: Preferences
  private let onboarding = Onboarding()
  private let stage = PaperStage()
  private let window = NSWindow()

  init(
    store: SettingsStore, preferences: Preferences, askForNotifications: @escaping () -> Void,
    onOpen: @escaping () -> Void, onClose: @escaping () -> Void
  ) {
    self.onClose = onClose
    self.store = store
    self.preferences = preferences
    super.init()
    let actions = OnboardingActions(
      askForNotifications: askForNotifications,
      createRepository: { [weak self] in self?.createRepository() },
      addRepository: { [weak self] in self?.addRepository() },
      open: onOpen)
    let content = NSHostingController(
      rootView: OnboardingView(actions: actions)
        .environment(store).environment(preferences).environment(onboarding).environment(stage))
    content.sizingOptions = []
    window.contentViewController = content
    window.styleMask = [.titled, .closable, .miniaturizable, .fullSizeContentView]
    window.title = preferences.language.strings.onboarding.windowTitle
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    // Without one the buttons to close and minimize would be on the edge of the strip's tile.
    window.toolbar = NSToolbar()
    window.toolbarStyle = .unified
    window.isMovableByWindowBackground = true
    window.backgroundColor = NSColor(Flexoki.bg)
    window.animationBehavior = .documentWindow
    window.collectionBehavior = .fullScreenNone
    window.setContentSize(PaperStage.size)
    window.isReleasedWhenClosed = false
    window.isRestorable = false
    window.tabbingMode = .disallowed
    window.delegate = self
    window.center()
  }

  func show() { AppWindows.show(window) }

  func setLanguage(_ language: AppLanguage) {
    window.title = language.strings.onboarding.windowTitle
  }

  /// Nil while no server runs.
  func connect(to client: ServerClient?) {
    onboarding.connect(to: client)
    // So that the user need not wait for them at the next step.
    if client != nil { Task { await store.loadModels(refresh: false) } }
  }

  /// Leaves the "h" to the menu bar, and its place to the main window.
  func leave() {
    window.delegate = nil
    NSAnimationContext.runAnimationGroup { context in
      context.duration = 0.2
      window.animator().alphaValue = 0
    } completionHandler: { [window] in
      MainActor.assumeIsolated {
        window.close()
        AppWindows.willClose(window)
      }
    }
  }

  /// Takes the "h" out of the window, with where on the screen it was.
  func takeIcon() -> (icon: NSImage, place: NSRect, screen: NSScreen)? {
    guard window.isVisible, let screen = window.screen, let icon = Self.icon(scale: screen.backingScaleFactor)
    else { return nil }
    stage.empty()
    let side = PaperStrip.side * stage.scale
    let place = NSRect(
      x: window.frame.minX + stage.center.x - side / 2, y: window.frame.maxY - stage.center.y - side / 2,
      width: side, height: side)
    return (icon, place, screen)
  }

  private static func icon(scale: CGFloat) -> NSImage? {
    let side: CGFloat = 256
    let renderer = ImageRenderer(
      content: PaperStripView(
        center: CGPoint(x: side / 2, y: side / 2), scale: side / PaperStrip.side, folds: 3, press: 1, rise: 1, glint: 0
      )
      .frame(width: side, height: side))
    renderer.scale = scale
    return renderer.nsImage
  }
}

/// The dialogs, with the words of those that the page opens (`HostService.ts` in `apps/server`, `Commands.ts` in
/// `apps/web`).
extension OnboardingWindow {
  private func createRepository() {
    let s = preferences.language.strings.repository
    let panel = NSSavePanel()
    panel.title = s.createDialogTitle
    panel.message = s.createDialogMessage
    panel.nameFieldLabel = s.createDialogNameLabel
    panel.nameFieldStringValue = ""
    panel.showsTagField = false
    panel.prompt = s.createDialogPrompt
    panel.canCreateDirectories = true
    add(from: panel) { [onboarding] in try await onboarding.createRepository(at: $0.path) }
  }

  private func addRepository() {
    let s = preferences.language.strings.repository
    let panel = NSOpenPanel()
    panel.canChooseFiles = false
    panel.canChooseDirectories = true
    panel.canCreateDirectories = true
    panel.message = s.pickFolderMessage
    panel.prompt = s.pickFolderPrompt
    add(from: panel) { [onboarding, window, preferences] folder in
      try await onboarding.addRepository(at: folder.path) { outerRepository in
        await Alerts.confirm(
          Self.gitQuestion(folder: folder, outerRepository: outerRepository, in: preferences.language),
          in: window, language: preferences.language)
      }
    }
  }

  private func add(from panel: NSSavePanel, _ add: @escaping (URL) async throws -> Void) {
    Task {
      guard await panel.beginSheetModal(for: window) == .OK, let url = panel.url else { return }
      do {
        try await add(url)
      } catch let error as RepositoryError {
        await Alerts.failed(error.message(in: preferences.language), in: window)
      } catch {
        await Alerts.failed(error.localizedDescription, in: window)
      }
    }
  }

  private static func gitQuestion(folder: URL, outerRepository: String?, in language: AppLanguage) -> String {
    let s = language.strings.repository
    let outerNote = outerRepository.map { s.confirmInitGitOuterNote(outerRepository: $0) } ?? ""
    return "\(s.confirmInitGitTitle(name: folder.lastPathComponent))\n\n\(s.confirmInitGitDetail(outerNote: outerNote))"
  }
}

extension OnboardingWindow: NSWindowDelegate {
  /// The user may come back from installing an agent.
  func windowDidBecomeKey(_ notification: Notification) {
    guard onboarding.step == .agents, store.catalogs.values.contains(where: { $0.error != nil }) else { return }
    Task { await store.loadModels(refresh: true) }
  }

  func windowWillClose(_ notification: Notification) {
    AppWindows.willClose(window)
    onClose()
  }
}
