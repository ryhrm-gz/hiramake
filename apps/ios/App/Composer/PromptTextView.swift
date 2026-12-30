import HiramakeCore
import SwiftUI

/// The text box of a message, with its mentions as chips, as in the Mac's app (`PromptTextView.swift` in `apps/macos`).
/// A chip is one character to the caret, and is copied as the text it stands for.
final class PromptTextView: UITextView {
  nonisolated static var textFont: UIFont { .systemFont(ofSize: 16) }

  private static let attributes: [NSAttributedString.Key: Any] = {
    let style = NSMutableParagraphStyle()
    style.lineSpacing = 3
    return [.font: textFont, .foregroundColor: UIColor(Flexoki.tx), .paragraphStyle: style]
  }()

  private let model: ComposerModel
  private var composer: WindowFrame.Composer
  private let onChange: () -> Void
  /// Counts the edits made here, for the page's text to be told from an older one of this text box.
  private var edit = 0
  /// The text is changed by the app itself.
  private var isChanging = false
  private let placeholderLabel = UILabel()

  init(model: ComposerModel, composer: WindowFrame.Composer, onChange: @escaping () -> Void) {
    self.model = model
    self.composer = composer
    self.onChange = onChange
    super.init(frame: .zero, textContainer: nil)
    delegate = self
    backgroundColor = .clear
    textContainerInset = UIEdgeInsets(top: 12, left: 16, bottom: 6, right: 16)
    textContainer.lineFragmentPadding = 0
    typingAttributes = Self.attributes
    font = Self.textFont
    textColor = UIColor(Flexoki.tx)
    tintColor = UIColor(Flexoki.cy)
    // What is written to an agent is often code, which these would change.
    smartQuotesType = .no
    smartDashesType = .no
    smartInsertDeleteType = .no
    inlinePredictionType = .no
    writingToolsBehavior = .none
    keyboardDismissMode = .interactive
    placeholderLabel.font = Self.textFont
    placeholderLabel.textColor = UIColor(Flexoki.tx2)
    placeholderLabel.isAccessibilityElement = false
    addSubview(placeholderLabel)
    show(composer.state.draft)
    model.textView = self
    if model.frame.takeQuote(of: composer) { goOnHere() }
    sendIfAsked()
    // The chips are pictures, in the colors of the theme they were drawn in.
    registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: Self, _) in view.redraw() }
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  private var language: AppLanguage { model.preferences.language }

  override func layoutSubviews() {
    super.layoutSubviews()
    let inset = textContainerInset
    let size = placeholderLabel.intrinsicContentSize
    placeholderLabel.frame = CGRect(
      x: inset.left, y: inset.top, width: bounds.width - inset.left - inset.right, height: size.height)
  }

  /// The user turns to the page.
  @objc func leave() { _ = resignFirstResponder() }

  // MARK: The message

  /// As the agent gets it.
  var message: String { PromptText.format(parts(in: NSRange(location: 0, length: textStorage.length))) }

  /// Takes what the page tells. Its text is shown only where it has every edit made here, as when it is emptied after
  /// the message was sent, or a comment was added in the page. The user goes on here after that.
  func update(_ composer: WindowFrame.Composer) {
    self.composer = composer
    if isEditable == composer.state.sending { isEditable = !composer.state.sending }
    placeholderLabel.text = composer.state.placeholder(in: language)
    accessibilityLabel = language.strings.composer.messageLabel
    accessibilityHint = placeholderLabel.text
    let draft = composer.state.draft
    if draft.edit == edit, draft.text != message { show(draft) }
    if model.frame.takeQuote(of: composer) { goOnHere() }
    sendIfAsked()
  }

  /// Not while the view is being updated, and once it is in the window.
  private func goOnHere() { Task { self.becomeFirstResponder() } }

  /// As with the send button, if the page asks for it.
  private func sendIfAsked() {
    guard model.frame.takeSubmit(of: composer) else { return }
    Task { model.send() }
  }

  private func show(_ draft: ComposerState.Draft) {
    edit = draft.edit
    model.picked.formUnion(draft.quotes)
    set(attributed(parse(draft.text)))
  }

  private func redraw() {
    let caret = selectedRange
    set(attributed(parts(in: NSRange(location: 0, length: textStorage.length))))
    selectedRange = caret
  }

  private func set(_ text: NSAttributedString) {
    isChanging = true
    attributedText = text
    selectedRange = NSRange(location: text.length, length: 0)
    typingAttributes = Self.attributes
    isChanging = false
    undoManager?.removeAllActions(withTarget: textStorage)
    resized()
  }

  private func parse(_ text: String) -> [PromptPart] {
    let state = composer.state
    return PromptText.parse(
      text, picked: model.picked, models: state.mentionable, threads: state.threads, terminals: state.terminals)
  }

  private func parts(in range: NSRange) -> [PromptPart] {
    var parts: [PromptPart] = []
    textStorage.enumerateAttribute(.attachment, in: range) { value, range, _ in
      let chip = value as? MentionChip
      parts.append(chip.map { .mention($0.mention) } ?? .text(textStorage.mutableString.substring(with: range)))
    }
    return parts
  }

  private func attributed(_ parts: [PromptPart]) -> NSAttributedString {
    let text = NSMutableAttributedString()
    for part in parts {
      switch part {
      case .text(let string): text.append(NSAttributedString(string: string, attributes: Self.attributes))
      case .mention(let mention):
        let chip = NSMutableAttributedString(
          attachment: MentionChip(
            mention, provider: composer.state.provider, language: language, style: traitCollection.userInterfaceStyle))
        chip.addAttributes(Self.attributes, range: NSRange(location: 0, length: chip.length))
        text.append(chip)
      }
    }
    return text
  }

  /// As if it was typed. The caret goes after `text`.
  private func replace(_ range: NSRange, with text: NSAttributedString) {
    isChanging = true
    textStorage.replaceCharacters(in: range, with: text)
    selectedRange = NSRange(location: range.location + text.length, length: 0)
    isChanging = false
    changed()
    scrollRangeToVisible(selectedRange)
  }

  func pick(_ suggestion: PromptSuggestion) {
    guard let trigger = model.completion.trigger else { return }
    unmarkText()
    let mention = suggestion.mention
    model.picked.insert(mention.text)
    model.completion.close()
    let gaps = trigger.gaps(in: textStorage.string)
    replace(trigger.range, with: attributed([.text(gaps.before), .mention(mention), .text(gaps.after)]))
    // Past the space that was there.
    if gaps.after.isEmpty { selectedRange = NSRange(location: selectedRange.location + 1, length: 0) }
  }

  private func changed() {
    // It comes here again with the text that the skill became.
    if markedTextRange == nil && turnStraySkillIntoText() { return }
    edit += 1
    typingAttributes = Self.attributes
    resized()
    onChange()
    model.perform(.edit(text: message, edit: edit))
    let state = composer.state
    model.completion.typed(
      before: textBeforeCaret, in: composer.id, provider: state.provider, cwd: state.cwd, terminals: state.terminals,
      models: state.mentionable)
  }

  /// Agents run a skill only at the start of the message.
  private func turnStraySkillIntoText() -> Bool {
    var stray: (range: NSRange, text: String)?
    textStorage.enumerateAttribute(.attachment, in: NSRange(location: 0, length: textStorage.length)) {
      value, range, stop in
      guard let mention = (value as? MentionChip)?.mention, mention.kind == .skill else { return }
      let before = textStorage.mutableString.substring(to: range.location)
      guard !before.allSatisfy(\.isWhitespace) else { return }
      stray = (range, mention.text)
      stop.pointee = true
    }
    guard let stray else { return false }
    let caret = selectedRange
    replace(stray.range, with: attributed([.text(stray.text)]))
    let moved = caret.location > stray.range.location ? stray.text.utf16.count - stray.range.length : 0
    selectedRange = NSRange(location: caret.location + moved, length: caret.length)
    return true
  }

  /// Nil while text is selected.
  private var textBeforeCaret: String? {
    let caret = selectedRange
    return caret.length == 0 ? textStorage.mutableString.substring(to: caret.location) : nil
  }

  private func resized() {
    placeholderLabel.isHidden = textStorage.length > 0
    invalidateIntrinsicContentSize()
  }

  // MARK: Keys, copies and pastes

  /// Of a keyboard that is connected. On that of the screen, Return breaks the line.
  override var keyCommands: [UIKeyCommand]? {
    let send = UIKeyCommand(input: "\r", modifierFlags: .command, action: #selector(sendMessage))
    send.wantsPriorityOverSystemBehavior = true
    return [send]
  }

  @objc private func sendMessage() { model.send() }

  override func becomeFirstResponder() -> Bool {
    let isFirst = super.becomeFirstResponder()
    if isFirst { model.tookKeyboard() }
    return isFirst
  }

  override func resignFirstResponder() -> Bool {
    let resigns = super.resignFirstResponder()
    if resigns { model.completion.close() }
    return resigns
  }

  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    if action == #selector(paste(_:)) { return isEditable && (UIPasteboard.general.hasStrings || UIPasteboard.general.hasImages) }
    return super.canPerformAction(action, withSender: sender)
  }

  override func copy(_ sender: Any?) {
    UIPasteboard.general.string = PromptText.format(parts(in: selectedRange))
  }

  override func cut(_ sender: Any?) {
    copy(sender)
    replace(selectedRange, with: NSAttributedString())
  }

  /// Always plain. A picture becomes a file of the message.
  override func paste(_ sender: Any?) {
    let pasteboard = UIPasteboard.general
    if pasteboard.hasStrings, let text = pasteboard.string {
      let lines = text.replacing("\r\n", with: "\n").replacing("\r", with: "\n")
      replace(selectedRange, with: attributed(parse(lines)))
    } else if let images = pasteboard.images {
      model.add(images.compactMap { DraftFile.photo($0) })
    }
  }
}

extension PromptTextView: UITextViewDelegate {
  func textViewDidChange(_ textView: UITextView) { if !isChanging { changed() } }

  func textViewDidChangeSelection(_ textView: UITextView) {
    if !isChanging { model.completion.movedCaret(before: textBeforeCaret) }
  }
}

/// `PromptTextView`, as high as its text until it scrolls.
struct PromptEditor: UIViewRepresentable {
  let model: ComposerModel
  let composer: WindowFrame.Composer
  @Binding var text: String

  func makeUIView(context: Context) -> PromptTextView {
    let text = $text
    let view = PromptTextView(model: model, composer: composer) { [weak model] in
      text.wrappedValue = model?.textView?.message ?? ""
    }
    view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    return view
  }

  func updateUIView(_ view: PromptTextView, context: Context) {
    view.update(composer)
    // Not while the view is being updated.
    let message = view.message
    if text != message { Task { text = message } }
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView view: PromptTextView, context: Context) -> CGSize? {
    guard let width = proposal.width, width.isFinite, width > 0 else { return nil }
    let least = composer.state.variant == .reply ? 44.0 : 72.0
    let height = view.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
    return CGSize(width: width, height: min(max(height.rounded(.up), least), 180))
  }
}
