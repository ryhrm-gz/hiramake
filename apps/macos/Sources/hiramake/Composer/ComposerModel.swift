import AppKit
import HiramakeCore
import SwiftUI

/// What the composers on the screen share: each pane can show one. The models of those behind another tab stay, so that
/// the card is as high as it was when its tab is shown again.
@MainActor
final class Composers {
  let frame: WindowFrame
  let preferences: Preferences
  /// Of the user's plans, for the line below each card.
  let usage: UsageStore
  let uploads: FileUploads
  /// The files and skills that were picked, which are drawn as chips also where the text alone doesn't tell.
  var picked: Set<String> = []
  /// The pane whose text box had the keyboard last.
  var keyboardPane: String?
  /// Of the composer with this id; nil once it is gone.
  var onHeight: (String, Double?) -> Void = { _, _ in }
  var onUsageWidth: (String, Double?) -> Void = { _, _ in }
  private var models: [String: ComposerModel] = [:]
  private var client: ServerClient?

  init(frame: WindowFrame, usage: UsageStore, preferences: Preferences) {
    self.frame = frame
    self.usage = usage
    self.preferences = preferences
    uploads = FileUploads { frame.perform(.composer(id: $0, $1)) }
    uploads.language = preferences.language
    Task { [weak self] in
      let ids = Observations {
        Set(frame.composerStates.keys).union(frame.paneStates.values.flatMap { $0.tabs.map(\.key) })
      }
      for await ids in ids { self?.keep(ids) }
    }
  }

  func connect(to client: ServerClient?) {
    self.client = client
    uploads.server = client
    for model in models.values { model.completion.source = client }
  }

  func setLanguage(_ language: AppLanguage) {
    uploads.language = language
    for model in models.values {
      model.completion.language = language
      model.textView?.updateLanguage(language)
    }
  }

  func model(of id: String) -> ComposerModel {
    if let model = models[id] { return model }
    let model = ComposerModel(id: id, composers: self)
    model.completion.source = client
    model.completion.language = preferences.language
    models[id] = model
    return model
  }

  /// Those of the composers on the screen.
  var shown: [ComposerModel] { frame.composers.map { model(of: $0.id) } }

  /// The tabs of all others are closed, or of a worktree that is not shown.
  private func keep(_ ids: Set<String>) {
    for id in models.keys where !ids.contains(id) {
      models[id] = nil
      onHeight(id, nil)
      onUsageWidth(id, nil)
    }
  }
}

/// One composer that the app lays over the page, of the tab with its id. The page has the message and sends it. What is
/// only on the screen is here: the menu, which image is enlarged, and where the card is.
@MainActor
@Observable
final class ComposerModel {
  let id: String
  @ObservationIgnored private unowned let composers: Composers
  let completion = PromptCompletion()
  /// The card's, which the page keeps room for.
  var height = 96.0 {
    didSet { if height != oldValue { composers.onHeight(id, height) } }
  }
  /// Of the `FollowUpTab` in that room, above the card.
  var tabHeight = 0.0
  /// Of what is told of the usage, which the page keeps clear of.
  var usageWidth = 0.0 {
    didSet { if usageWidth != oldValue { composers.onUsageWidth(id, usageWidth) } }
  }
  /// Files that it takes are dragged over its pane.
  var isDropTarget = false
  /// The key of the file whose image is shown over the thread's pane.
  var enlarged: String?
  /// Where the pointer is the composer's rather than the page's.
  @ObservationIgnored var cardRect = CGRect.zero
  @ObservationIgnored var menuRect = CGRect.zero
  @ObservationIgnored var enlargedRect = CGRect.zero
  /// Where files can be dropped. Empty while the page covers the card, and behind another tab: a text box that goes
  /// while files are over it isn't told that they left.
  @ObservationIgnored var paneRect = CGRect.zero {
    didSet { if paneRect.isEmpty { isDropTarget = false } }
  }
  var usageRect: CGRect {
    CGRect(x: cardRect.maxX - usageWidth, y: cardRect.maxY, width: usageWidth, height: UsageLine.height)
  }
  @ObservationIgnored weak var textView: PromptTextView?

  fileprivate init(id: String, composers: Composers) {
    self.id = id
    self.composers = composers
  }

  var frame: WindowFrame { composers.frame }
  var preferences: Preferences { composers.preferences }
  var usage: UsageStore { composers.usage }
  var uploads: FileUploads { composers.uploads }
  var picked: Set<String> {
    get { composers.picked }
    set { composers.picked = newValue }
  }

  /// What the page tells of it. Nil while its tab is behind another.
  var composer: WindowFrame.Composer? { frame.composer(id) }

  /// The pane that shows it.
  private var pane: String? {
    frame.pane(showing: id)?.id ?? (frame.panes.count == 1 ? frame.panes.first?.id : nil)
  }

  /// Whether any of what it draws is at this place of the page.
  func covers(_ place: CGPoint) -> Bool {
    [cardRect, menuRect, usageRect, enlargedRect].contains { $0.contains(place) }
  }

  func perform(_ action: ComposerAction) {
    frame.perform(.composer(id: id, action))
  }

  var takesFiles: Bool { composer?.state.takesFiles ?? false }

  func add(_ files: [DraftFile]) {
    if takesFiles { uploads.add(files, to: id) }
  }

  func remove(_ file: ComposerState.Draft.File) { uploads.remove(file.key, from: id) }

  /// False if there is nothing to send now. While a turn runs, `other` does what the send key doesn't.
  @discardableResult
  func send(other: Bool = false) -> Bool {
    guard let textView, let state = composer?.state, state.canSend(textView.message) else { return false }
    completion.close()
    perform(.submit(other ? preferences.followUp.other : preferences.followUp))
    return true
  }

  /// True when this composer is the sole standalone composer with no panes (the New Thread screen).
  private var isStandalone: Bool {
    frame.panes.isEmpty && frame.composers.contains(where: { $0.id == id })
  }

  /// The text box has the keyboard, so its pane is the one the user is in.
  func tookKeyboard() {
    if let pane {
      composers.keyboardPane = pane
      frame.perform(.focusPane(pane: pane))
    } else if isStandalone {
      composers.keyboardPane = "standalone"
    }
  }

  /// The text box of a pane's shown tab goes on with the keyboard of the one before, unless something else has it now.
  func passKeyboard() {
    let takes: Bool
    if let pane {
      takes = composers.keyboardPane == pane || (composers.keyboardPane == "standalone" && frame.panes.count == 1)
    } else if isStandalone {
      takes = true
    } else {
      takes = false
    }
    guard takes, let textView, let window = textView.window, window.firstResponder !== textView else { return }
    if window.firstResponder === window {
      window.makeFirstResponder(textView)
    } else {
      composers.keyboardPane = nil
    }
  }

  func pickFiles() {
    guard let window = textView?.window else { return }
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = true
    panel.beginSheetModal(for: window) { [weak self] answer in
      if answer == .OK { self?.add(panel.urls.map { DraftFile($0) }) }
    }
  }
}
