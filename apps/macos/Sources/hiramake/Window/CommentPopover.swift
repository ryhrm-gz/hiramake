import AppKit
import HiramakeCore
import SwiftUI

/// Shows the forms for comments on passages of the page, each at the end of its passage. Where one is, and for how long
/// it is there, is up to the page.
@MainActor
final class CommentPopovers {
  private let frame: WindowFrame
  private let page: NSView
  private let preferences: Preferences
  private var popovers: [String: CommentPopover] = [:]

  /// `page` is as large as the page, whose places it goes by.
  init(frame: WindowFrame, page: NSView, preferences: Preferences) {
    self.frame = frame
    self.page = page
    self.preferences = preferences
    Task { [weak self, frame] in
      for await forms in Observations({ frame.commentForms }) { self?.show(forms) }
    }
  }

  private func show(_ forms: [String: CommentFormState]) {
    for (id, popover) in popovers where forms[id] == nil {
      popovers[id] = nil
      popover.close()
    }
    for (id, form) in forms {
      if let popover = popovers[id] {
        popover.canSend = form.canSend
        popover.show(at: form.end, of: page)
      } else {
        let popover = CommentPopover(
          passage: form.passage,
          preferences: preferences,
          canSend: form.canSend,
          onSubmit: { [frame] in frame.perform(.submitComment(id: id, $0, send: $1)) },
          onClose: { [frame] in frame.perform(.closeCommentForm(id: id)) })
        popovers[id] = popover
        popover.show(at: form.end, of: page)
        popover.takeKeyboard()
      }
    }
  }
}

/// One form. A press elsewhere closes it only while nothing is written, and it stays when the app loses the front, as the
/// user may get something from another one.
@MainActor
private final class CommentPopover {
  private let popover: InstantPopover<CommentForm>
  private var presses: Any?

  var canSend: Bool {
    get { popover.content.canSend }
    set { if newValue != canSend { popover.content.canSend = newValue } }
  }

  init(
    passage: String, preferences: Preferences, canSend: Bool, onSubmit: @escaping (String, Bool) -> Void,
    onClose: @escaping () -> Void
  ) {
    let draft = CommentDraft()
    popover = InstantPopover(
      CommentForm(
        passage: passage, draft: draft, preferences: preferences, canSend: canSend, onSubmit: onSubmit,
        onClose: onClose),
      behavior: .applicationDefined)
    // The system does so along with the window.
    popover.onClose = onClose
    presses = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown, .otherMouseDown]) {
      [weak popover] event in
      if let popover, popover.isShown, draft.isEmpty, !popover.contains(event) { onClose() }
      return event
    }
  }

  func show(at end: PagePlace, of page: NSView) {
    // An empty place would stand for all of the page.
    let end = CGRect(x: end.x, y: end.y, width: max(end.width, 1), height: max(end.height, 1))
    // Below it, where the passage is still seen: the page goes down from its top, as the view does.
    popover.show(at: end, of: page, edge: .maxY)
  }

  func takeKeyboard() { popover.takeKeyboard() }

  func close() {
    if let presses { NSEvent.removeMonitor(presses) }
    presses = nil
    popover.onClose = {}
    popover.close()
  }
}
