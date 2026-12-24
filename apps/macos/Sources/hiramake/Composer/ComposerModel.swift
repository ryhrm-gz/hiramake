import AppKit
import HiramakeCore
import SwiftUI

/// The composer that the app lays over the page. The page has the message and sends it. What is only on the screen is
/// here: the menu, the images of the files, and where the card is.
@MainActor
@Observable
final class ComposerModel {
  let frame: WindowFrame
  let preferences: Preferences
  let completion = PromptCompletion()
  /// Of the user's plans, for the line below the card.
  let usage: UsageStore
  /// The card's, which the page keeps room for.
  var height = 96.0 {
    didSet { onHeight(height) }
  }
  /// Of the `FollowUpTab` in that room, above the card.
  var tabHeight = 0.0
  /// Of what is told of the usage, which the page keeps clear of.
  var usageWidth = 0.0 {
    didSet { onUsageWidth(usageWidth) }
  }
  /// Files are dragged over the card.
  var isDropTarget = false
  /// Where the pointer is the composer's rather than the page's.
  @ObservationIgnored var cardRect = CGRect.zero
  @ObservationIgnored var menuRect = CGRect.zero
  var usageRect: CGRect {
    CGRect(x: cardRect.maxX - usageWidth, y: cardRect.maxY, width: usageWidth, height: UsageLine.height)
  }
  @ObservationIgnored let uploads: FileUploads
  /// The files and skills that were picked, which are drawn as chips also where the text alone doesn't tell.
  @ObservationIgnored var picked: Set<String> = []
  /// The text box had the keyboard last.
  @ObservationIgnored var hasKeyboard = false
  /// Of the shown tab.
  @ObservationIgnored weak var textView: PromptTextView?
  @ObservationIgnored var onHeight: (Double) -> Void = { _ in }
  @ObservationIgnored var onUsageWidth: (Double) -> Void = { _ in }
  /// Gives the page a key that is its own, though the text box has the keyboard.
  @ObservationIgnored var onPageShortcut: (NSEvent) -> Void = { _ in }

  init(frame: WindowFrame, usage: UsageStore, preferences: Preferences) {
    self.frame = frame
    self.usage = usage
    self.preferences = preferences
    uploads = FileUploads { frame.perform(.composer(id: $0, $1)) }
  }

  func connect(to client: ServerClient?) {
    uploads.server = client
    completion.source = client
  }

  func perform(_ action: ComposerAction) {
    guard let composer = frame.composer else { return }
    frame.perform(.composer(id: composer.id, action))
  }

  var takesFiles: Bool { frame.composer?.state.takesFiles ?? false }

  func add(_ files: [DraftFile]) {
    guard let composer = frame.composer, takesFiles else { return }
    uploads.add(files, to: composer.id)
  }

  func remove(_ file: ComposerState.Draft.File) {
    guard let composer = frame.composer, !composer.state.sending else { return }
    uploads.remove(file.key, from: composer.id)
  }

  /// False if there is nothing to send now. While a turn runs, `other` does what the send key doesn't.
  @discardableResult
  func send(other: Bool = false) -> Bool {
    guard let textView, let state = frame.composer?.state, state.canSend(textView.message) else { return false }
    completion.close()
    perform(.submit(other ? preferences.followUp.other : preferences.followUp))
    return true
  }

  /// The text box of the shown tab goes on with the keyboard of the one before, unless something else has it now.
  func passKeyboard() {
    guard hasKeyboard, let textView, let window = textView.window, window.firstResponder !== textView else { return }
    if window.firstResponder === window {
      window.makeFirstResponder(textView)
    } else {
      hasKeyboard = false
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
