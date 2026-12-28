import AppKit
import HiramakeCore
import SwiftUI

/// Shows the prompt that an agent got for a git action, at the button in the page that opened it. It stays until
/// another place or the button is clicked.
@MainActor
final class GitPromptPopover {
  private let frame: WindowFrame
  private let page: NSView
  private let preferences: Preferences
  private var popover: InstantPopover<GitPromptText>?
  private var shown: WindowFrame.Open<GitPromptState>?
  private var events: Any?
  private var deactivation: Task<Void, Never>?

  /// `page` is as large as the page, whose places it goes by.
  init(frame: WindowFrame, page: NSView, preferences: Preferences) {
    self.frame = frame
    self.page = page
    self.preferences = preferences
    Task { [weak self, frame] in
      for await prompt in Observations({ frame.gitPrompt }) { self?.show(prompt) }
    }
  }

  private func show(_ prompt: WindowFrame.Open<GitPromptState>?) {
    guard prompt != shown else { return }
    if prompt?.id != shown?.id { close() }
    guard let prompt else { return }
    let popover = popover ?? open(prompt)
    shown = prompt
    // The page goes down from its top, as the view does.
    popover.show(at: prompt.state.button.frame, of: page, edge: .minY)
  }

  private func open(_ prompt: WindowFrame.Open<GitPromptState>) -> InstantPopover<GitPromptText> {
    let popover = InstantPopover(
      GitPromptText(text: prompt.state.text, preferences: preferences), behavior: .applicationDefined)
    popover.onClose = { [weak self] in
      self?.close()
      self?.frame.perform(.closeGitPrompt(id: prompt.id))
    }
    // A transient one would do so by itself, but keeps a press on the button from the page, which closes it then. The
    // keyboard is still the composer's or the page's.
    events = NSEvent.addLocalMonitorForEvents(
      matching: [.keyDown, .leftMouseDown, .rightMouseDown, .otherMouseDown]
    ) { [weak popover] event in
      guard let popover, popover.isShown else { return event }
      if event.type == .keyDown {
        // Escape is the input method's while it composes.
        let input = event.window?.firstResponder as? NSTextInputClient
        guard MenuKey(event) == .close, input?.hasMarkedText() != true else { return event }
        popover.close()
        return nil
      }
      if !popover.contains(event) { popover.close() }
      return event
    }
    deactivation = Task { [weak popover] in
      for await _ in NotificationCenter.default.notifications(named: NSApplication.didResignActiveNotification) {
        popover?.close()
      }
    }
    self.popover = popover
    return popover
  }

  private func close() {
    deactivation?.cancel()
    if let events { NSEvent.removeMonitor(events) }
    events = nil
    shown = nil
    let closing = popover
    popover = nil
    closing?.onClose = {}
    closing?.close()
  }
}

private struct GitPromptText: View {
  let text: String
  let preferences: Preferences

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 8) {
        Text(preferences.language.strings.git.systemPrompt)
          .font(.system(size: 12, weight: .medium))
          .accessibilityAddTraits(.isHeader)
        Text(text)
          .font(.system(size: 12, design: .monospaced))
          .lineSpacing(4)
          .textSelection(.enabled)
          .fixedSize(horizontal: false, vertical: true)
      }
      .foregroundStyle(Flexoki.tx2)
      .padding(.horizontal, 14)
      .padding(.vertical, 12)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .scrollBounceBehavior(.basedOnSize)
    .frame(width: 384)
    .frame(maxHeight: 320)
    .fixedSize(horizontal: false, vertical: true)
    .popoverGround()
  }
}
