import HiramakeCore
import SwiftUI

/// The composers of the page's tabs. The models of those that are not shown now stay, so that the card is as high as it
/// was when its tab is shown again.
final class Composers {
  let frame: WindowFrame
  let preferences: Preferences
  /// Of the user's plans, for the line below the card.
  let usage: UsageStore
  let uploads: FileUploads
  /// The files and skills that were picked, which are drawn as chips also where the text alone doesn't tell.
  var picked: Set<String> = []
  /// Of the composer with this id; nil once it is gone.
  var onHeight: (String, Double?) -> Void = { _, _ in }
  var onUsageWidth: (String, Double?) -> Void = { _, _ in }
  var language: AppLanguage {
    didSet {
      uploads.language = language
      for model in models.values { model.completion.language = language }
    }
  }
  private var models: [String: ComposerModel] = [:]
  private var client: ServerClient?

  init(frame: WindowFrame, usage: UsageStore, preferences: Preferences) {
    self.frame = frame
    self.usage = usage
    self.preferences = preferences
    language = preferences.language
    uploads = FileUploads { frame.perform(.composer(id: $0, $1)) }
    uploads.language = language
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

  func model(of id: String) -> ComposerModel {
    if let model = models[id] { return model }
    let model = ComposerModel(id: id, composers: self)
    model.completion.source = client
    model.completion.language = language
    models[id] = model
    return model
  }

  /// The tabs of all others are closed, or of a worktree that is not shown.
  private func keep(_ ids: Set<String>) {
    for id in models.keys where !ids.contains(id) {
      models[id] = nil
      onHeight(id, nil)
      onUsageWidth(id, nil)
    }
  }
}

/// One composer that the app lays over the page, of the tab with its id. The page has the message and sends it.
@Observable
final class ComposerModel {
  let id: String
  @ObservationIgnored private unowned let composers: Composers
  let completion = PromptCompletion()
  /// The card's, which the page keeps room for.
  var height = 96.0 {
    didSet { if height != oldValue { composers.onHeight(id, height) } }
  }
  /// Of what is told of the usage, which the page keeps clear of.
  var usageWidth = 0.0 {
    didSet { if usageWidth != oldValue { composers.onUsageWidth(id, usageWidth) } }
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

  func perform(_ action: ComposerAction) { frame.perform(.composer(id: id, action)) }

  func add(_ files: [DraftFile]) {
    if composer?.state.takesFiles == true { uploads.add(files, to: id) }
  }

  func remove(_ file: ComposerState.Draft.File) { uploads.remove(file.key, from: id) }

  /// Does nothing if there is nothing to send now. While a turn runs, `other` does what the button doesn't.
  func send(other: Bool = false) {
    guard let textView, let state = composer?.state, state.canSend(textView.message) else { return }
    completion.close()
    perform(.submit(other ? preferences.followUp.other : preferences.followUp))
    // The user goes on by reading.
    _ = textView.resignFirstResponder()
  }

  /// The text box has the keyboard, so its pane is the one the user is in.
  func tookKeyboard() {
    if let pane = frame.pane(showing: id) { frame.perform(.focusPane(pane: pane.id)) }
  }
}
