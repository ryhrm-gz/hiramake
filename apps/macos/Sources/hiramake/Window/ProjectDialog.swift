import AppKit
import HiramakeCore
import SwiftUI

/// Shows the form for a new project in a dialog over the window, for as long as the page has it. The page keeps what is
/// filled in, also while the dialog is closed.
@MainActor
final class ProjectDialog {
  private let frame: WindowFrame
  private let window: NSWindow
  private let preferences: Preferences
  private var open: (draft: ProjectDraft, sheet: DialogWindow, presses: Any?)?

  init(frame: WindowFrame, window: NSWindow, preferences: Preferences) {
    self.frame = frame
    self.window = window
    self.preferences = preferences
    Task { [weak self, frame] in
      for await form in Observations({ frame.projectForm }) { self?.show(form) }
    }
  }

  /// Its own window, which what is asked and told meanwhile goes over.
  var sheet: NSWindow? { open?.sheet }

  private func show(_ form: ProjectFormState?) {
    guard let form else { return close() }
    if let open { open.draft.form = form } else { open(form) }
  }

  private func open(_ form: ProjectFormState) {
    let draft = ProjectDraft(form, perform: { [frame] in frame.perform(.projectForm($0)) })
    let sheet = DialogWindow(ProjectDialogView(draft: draft, frame: frame).environment(preferences))
    sheet.title = preferences.language.strings.sidebar.newProject
    sheet.onSubmit = draft.submit
    sheet.onClose = draft.close
    // The window itself gets none while there is a sheet over it.
    let presses = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown, .otherMouseDown]) {
      [weak window, weak sheet] event in
      guard let window, let sheet, event.window === window else { return event }
      sheet.pressedOutside()
      return nil
    }
    open = (draft, sheet, presses)
    window.beginSheet(sheet)
  }

  private func close() {
    guard let open else { return }
    self.open = nil
    if let presses = open.presses { NSEvent.removeMonitor(presses) }
    // What is still asked in it is answered with no.
    if let question = open.sheet.attachedSheet { open.sheet.endSheet(question, returnCode: .cancel) }
    window.endSheet(open.sheet)
  }
}

/// A window that is only its content. Its keys come after the input method, while the text of that is marked.
private final class DialogWindow: NSWindow {
  /// ⌘↵, wherever the keyboard is in it.
  var onSubmit: () -> Void = {}
  /// Esc, or a press beside it.
  var onClose: () -> Void = {}
  private var hasBegun = false

  init(_ content: some View) {
    super.init(contentRect: .zero, styleMask: [.titled, .fullSizeContentView], backing: .buffered, defer: true)
    let host = NSHostingController(rootView: content)
    host.sizingOptions = .preferredContentSize
    host.safeAreaRegions = []
    contentViewController = host
    titlebarAppearsTransparent = true
    titleVisibility = .hidden
    isReleasedWhenClosed = false
  }

  /// Closes only the menu that is open in it, if one is, which has the keyboard then.
  func pressedOutside() {
    guard attachedSheet == nil else { return }
    if isKeyWindow { onClose() } else { makeKey() }
  }

  /// The first field goes on after what is in it. That is selected once the field has the keyboard, and would be gone
  /// with the next key.
  override func makeFirstResponder(_ responder: NSResponder?) -> Bool {
    let isTaken = super.makeFirstResponder(responder)
    if !hasBegun, let editor = firstResponder as? NSTextView, editor.isFieldEditor {
      hasBegun = true
      Task { editor.moveToEndOfDocument(nil) }
    }
    return isTaken
  }

  override func sendEvent(_ event: NSEvent) {
    if event.type == .keyDown, !isComposing, MenuKey(event) == .close { onClose() } else { super.sendEvent(event) }
  }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    guard !isComposing, event.isReturn, event.heldKeys == .command else { return super.performKeyEquivalent(with: event) }
    onSubmit()
    return true
  }

  private var isComposing: Bool { (firstResponder as? NSTextView)?.hasMarkedText() == true }
}
