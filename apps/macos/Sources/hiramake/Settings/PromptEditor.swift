import AppKit
import HiramakeCore
import SwiftUI

/// The text of a part of a prompt, as high as all of it. It is saved once the user turns to something else.
struct PromptPartEditor: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let prompt: Prompt
  let part: String
  let setting: PromptSetting
  let editors: PromptEditors
  let margin: CGFloat

  var body: some View {
    let language = preferences.language
    let text = setting.text(part, of: prompt, in: language)
    let margins = NSSize(width: margin, height: 10)
    let title = PromptSituation(part)?.title(in: language)
    PromptTextBox(
      text: text, variables: prompt.variables, margins: margins,
      label: [prompt.title(in: language), title].compactMap(\.self).joined(separator: ", "), editors: editors,
      onChange: { next in store.editPrompt(prompt) { $0.edit(part, of: prompt, to: next, in: language) } },
      onEnd: { Task { await store.savePrompts() } }
    )
    .overlay(alignment: .topLeading) {
      if text.isEmpty {
        Text(language.strings.prompts.nothingSent)
          .font(Font(PromptPartTextView.textFont))
          .foregroundStyle(Flexoki.tx3)
          .padding(.horizontal, margins.width)
          .padding(.vertical, margins.height)
          .allowsHitTesting(false)
          .accessibilityHidden(true)
      }
    }
  }
}

/// The text boxes of a prompt, for a variable to go where the user was last.
@MainActor
final class PromptEditors {
  fileprivate weak var last: PromptPartTextView?
  fileprivate let all = NSHashTable<PromptPartTextView>.weakObjects()

  func insert(_ text: String) {
    guard let target, let window = target.window else { return }
    window.makeFirstResponder(target)
    target.insertText(text, replacementRange: target.selectedRange())
  }

  /// The topmost until the user is in one, or once that one is gone.
  private var target: PromptPartTextView? {
    if let last, last.window != nil { return last }
    return all.allObjects.filter { $0.window != nil }.max { top(of: $0) < top(of: $1) }
  }

  private func top(of view: NSView) -> CGFloat { view.convert(view.bounds, to: nil).maxY }
}

private struct PromptTextBox: NSViewRepresentable {
  let text: String
  let variables: [PromptVariable]
  let margins: NSSize
  let label: String
  let editors: PromptEditors
  let onChange: (String) -> Void
  let onEnd: () -> Void

  func makeNSView(context: Context) -> PromptPartTextView {
    let view = PromptPartTextView.make(margins: margins)
    editors.all.add(view)
    return view
  }

  func updateNSView(_ view: PromptPartTextView, context: Context) {
    view.setAccessibilityLabel(label)
    view.variables = variables
    view.onChange = onChange
    view.onFocus = { [weak view, editors] in editors.last = view }
    view.onEnd = onEnd
    view.show(text)
  }

  func sizeThatFits(_ proposal: ProposedViewSize, nsView view: PromptPartTextView, context: Context) -> CGSize? {
    guard let width = proposal.width, width.isFinite, width > 0 else { return nil }
    return CGSize(width: width, height: view.height(inWidth: width))
  }
}

/// Marks the variables in its text. The page scrolls, not the text box.
final class PromptPartTextView: NSTextView {
  static let textFont = NSFont.monospacedSystemFont(ofSize: 12, weight: .regular)
  private static let attributes: [NSAttributedString.Key: Any] = {
    let style = NSMutableParagraphStyle()
    style.lineSpacing = 4
    return [.font: textFont, .foregroundColor: NSColor(Flexoki.tx), .paragraphStyle: style]
  }()

  var variables: [PromptVariable] = [] {
    didSet { if variables != oldValue { markVariables() } }
  }
  var onChange: (String) -> Void = { _ in }
  var onFocus: () -> Void = {}
  var onEnd: () -> Void = {}
  private let ownUndoManager = UndoManager()
  /// Something was typed, for which the view may still have to grow.
  private var hasTyped = false

  static func make(margins: NSSize) -> PromptPartTextView {
    // The layout manager of TextKit 1 has attributes that are not the text's own.
    let view = PromptPartTextView(usingTextLayoutManager: false)
    view.setUpAsTextBox()
    view.isVerticallyResizable = false
    view.textContainerInset = margins
    view.isRichText = false
    view.defaultParagraphStyle = attributes[.paragraphStyle] as? NSParagraphStyle
    view.typingAttributes = attributes
    return view
  }

  /// Takes a text that was not typed here, as after a reset.
  func show(_ text: String) {
    guard string != text else { return }
    textStorage?.setAttributedString(NSAttributedString(string: text, attributes: Self.attributes))
    typingAttributes = Self.attributes
    ownUndoManager.removeAllActions()
    markVariables()
  }

  override var undoManager: UndoManager? { ownUndoManager }

  override func didChangeText() {
    super.didChangeText()
    markVariables()
    hasTyped = true
    onChange(string)
  }

  /// The text scrolls to what is typed before there is room for a new line.
  override func setFrameSize(_ size: NSSize) {
    let grows = size.height > frame.height
    super.setFrameSize(size)
    guard grows, hasTyped else { return }
    hasTyped = false
    // The page has its new height only after this.
    Task { scrollRangeToVisible(selectedRange()) }
  }

  override func becomeFirstResponder() -> Bool {
    let becomes = super.becomeFirstResponder()
    if becomes { onFocus() }
    return becomes
  }

  override func resignFirstResponder() -> Bool {
    let resigns = super.resignFirstResponder()
    if resigns { onEnd() }
    return resigns
  }

  private func markVariables() {
    guard let layoutManager else { return }
    let all = NSRange(location: 0, length: (string as NSString).length)
    layoutManager.removeTemporaryAttribute(.backgroundColor, forCharacterRange: all)
    layoutManager.removeTemporaryAttribute(.foregroundColor, forCharacterRange: all)
    for range in PromptVariable.ranges(of: variables, in: string) {
      layoutManager.addTemporaryAttributes(
        [.backgroundColor: NSColor(Flexoki.cyBg), .foregroundColor: NSColor(Flexoki.cyTx)], forCharacterRange: range)
    }
  }

  /// SwiftUI asks for widths that the view does not get, so the text goes back to the width it is shown in.
  func height(inWidth width: CGFloat) -> CGFloat {
    guard let textContainer, let layoutManager else { return 0 }
    let shown = textContainer.size
    defer { if textContainer.size != shown { textContainer.size = shown } }
    textContainer.size = NSSize(width: max(width - 2 * textContainerInset.width, 1), height: .greatestFiniteMagnitude)
    layoutManager.ensureLayout(for: textContainer)
    return (layoutManager.usedRect(for: textContainer).height + 2 * textContainerInset.height).rounded(.up)
  }
}
