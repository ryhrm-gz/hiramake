import AppKit
import HiramakeCore
import SwiftUI

/// The text box of a message, with its mentions as chips. A chip is one character to the caret, and is copied as the
/// text it stands for. While the menu is open, its keys move through it and pick from it first.
final class PromptTextView: NSTextView {
  nonisolated static let lineHeight = 22.0
  private nonisolated static var textFont: NSFont { .systemFont(ofSize: 14) }
  /// From the top of a line, whose text is in its middle.
  nonisolated static let baseline = (lineHeight + textFont.ascender + textFont.descender) / 2
  private static let margins = NSEdgeInsets(top: 12, left: 16, bottom: 4, right: 16)

  private static let attributes: [NSAttributedString.Key: Any] = {
    let style = NSMutableParagraphStyle()
    // Also for the empty last line, which the layout manager doesn't ask about.
    style.minimumLineHeight = lineHeight
    style.maximumLineHeight = lineHeight
    return [.font: textFont, .foregroundColor: NSColor(Flexoki.tx), .paragraphStyle: style]
  }()

  private var model: ComposerModel?
  private var composer: WindowFrame.Composer?
  private var onChange: () -> Void = {}
  /// Counts the edits made here, for the page's text to be told from an older one of this text box.
  private var edit = 0
  /// The text changes, and the caret with it.
  private var isChanging = false
  /// The page has added a quote, and the user goes on here once this is in the window.
  private var wantsKeyboard = false
  private let ownUndoManager = UndoManager()

  var provider: ProviderKind { composer?.state.provider ?? .claude }

  var placeholder = "" {
    didSet {
      guard placeholder != oldValue else { return }
      setAccessibilityPlaceholderValue(placeholder)
      needsDisplay = true
    }
  }

  static func make(
    model: ComposerModel, composer: WindowFrame.Composer, onChange: @escaping () -> Void
  ) -> PromptTextView {
    // The layout manager of TextKit 1 draws the cells of the chips.
    let view = PromptTextView(usingTextLayoutManager: false)
    view.model = model
    view.composer = composer
    view.onChange = onChange
    view.setUp()
    view.show(composer.state.draft)
    model.textView = view
    view.wantsKeyboard = model.frame.takeQuote(of: composer)
    view.sendIfAsked()
    return view
  }

  private func setUp() {
    setUpAsTextBox()
    textContainerInset = NSSize(width: Self.margins.left, height: (Self.margins.top + Self.margins.bottom) / 2)
    textContainer?.widthTracksTextView = false
    layoutManager?.delegate = self
    // Or undo would bring back text in place of a chip. What is pasted is plain all the same.
    isRichText = true
    usesRuler = false
    // It would write over the chips.
    writingToolsBehavior = .none
    typingAttributes = Self.attributes
    setAccessibilityLabel(language.strings.composer.messageLabel)
  }

  private var language: AppLanguage { model?.preferences.language ?? .fallback }

  func updateLanguage(_ language: AppLanguage) {
    setAccessibilityLabel(language.strings.composer.messageLabel)
    if let composer { placeholder = composer.state.placeholder(in: language) }
  }

  // MARK: The message

  /// As the agent gets it.
  var message: String { PromptText.format(parts(in: NSRange(location: 0, length: string.utf16.count))) }

  /// Takes what the page tells. Its text is shown only where it has every edit made here, as when it is emptied after
  /// the message was sent, or a comment was added in the page. The user goes on here after that.
  func update(_ composer: WindowFrame.Composer) {
    let isOtherProvider = composer.state.provider != provider
    self.composer = composer
    let isLocked = composer.state.sending
    if isEditable == isLocked { isEditable = !isLocked }
    let draft = composer.state.draft
    if draft.edit == edit, draft.text != message { show(draft) }
    if isOtherProvider { needsDisplay = true }
    if model?.frame.takeQuote(of: composer) == true {
      wantsKeyboard = true
      // Not while the view is being updated.
      Task { self.takeKeyboardIfWanted() }
    }
    sendIfAsked()
  }

  private func takeKeyboardIfWanted() {
    guard wantsKeyboard, let window else { return }
    wantsKeyboard = false
    window.makeFirstResponder(self)
  }

  /// As with the send key, if the page asks for it.
  private func sendIfAsked() {
    guard let model, let composer, model.frame.takeSubmit(of: composer) else { return }
    Task { model.send() }
  }

  private func show(_ draft: ComposerState.Draft) {
    edit = draft.edit
    model?.picked.formUnion(draft.quotes)
    let text = attributed(parse(draft.text))
    isChanging = true
    textStorage?.setAttributedString(text)
    setSelectedRange(NSRange(location: text.length, length: 0))
    isChanging = false
    ownUndoManager.removeAllActions()
    resized()
  }

  private func parse(_ text: String) -> [PromptPart] {
    PromptText.parse(
      text, picked: model?.picked ?? [], models: composer?.state.mentionable ?? [],
      threads: composer?.state.threads ?? [], terminals: composer?.state.terminals ?? [])
  }

  private func parts(in range: NSRange) -> [PromptPart] {
    guard let textStorage else { return [] }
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
        let chip = NSMutableAttributedString(attachment: MentionChip(mention, language: language))
        let title: [NSAttributedString.Key: Any] = [.toolTip: mention.title(in: language)]
        chip.addAttributes(Self.attributes.merging(title) { $1 }, range: NSRange(location: 0, length: chip.length))
        text.append(chip)
      }
    }
    return text
  }

  /// As if it was typed. The caret goes after `text`.
  private func replace(_ range: NSRange, with text: NSAttributedString) {
    guard shouldChangeText(in: range, replacementString: text.string) else { return }
    textStorage?.replaceCharacters(in: range, with: text)
    setSelectedRange(NSRange(location: range.location + text.length, length: 0))
    didChangeText()
    scrollRangeToVisible(selectedRange())
  }

  private func insert(_ text: String) {
    let lines = text.replacing("\r\n", with: "\n").replacing("\r", with: "\n")
    breakUndoCoalescing()
    replace(selectedRange(), with: attributed(parse(lines)))
  }

  func pick(_ suggestion: PromptSuggestion) {
    guard let model, let trigger = model.completion.trigger else { return }
    let mention = suggestion.mention
    model.picked.insert(mention.text)
    model.completion.close()
    let gaps = trigger.gaps(in: string)
    breakUndoCoalescing()
    replace(trigger.range, with: attributed([.text(gaps.before), .mention(mention), .text(gaps.after)]))
    // Past the space that was there.
    let caret = selectedRange().location
    if gaps.after.isEmpty { setSelectedRange(NSRange(location: caret + 1, length: 0)) }
  }

  override func shouldChangeText(in range: NSRange, replacementString: String?) -> Bool {
    isChanging = super.shouldChangeText(in: range, replacementString: replacementString)
    return isChanging
  }

  override func didChangeText() {
    super.didChangeText()
    isChanging = false
    // It comes here again with the text that the skill became.
    if !hasMarkedText() && turnStraySkillIntoText() { return }
    edit += 1
    resized()
    onChange()
    model?.perform(.edit(text: message, edit: edit))
    if let composer {
      let state = composer.state
      model?.completion.typed(
        before: textBeforeCaret, in: composer.id, provider: state.provider, cwd: state.cwd, terminals: state.terminals,
        models: state.mentionable)
    }
  }

  /// Agents run a skill only at the start of the message.
  private func turnStraySkillIntoText() -> Bool {
    guard let textStorage else { return false }
    var stray: (range: NSRange, text: String)?
    let all = NSRange(location: 0, length: textStorage.length)
    textStorage.enumerateAttribute(.attachment, in: all) { value, range, stop in
      guard let mention = (value as? MentionChip)?.mention, mention.kind == .skill else { return }
      let before = textStorage.mutableString.substring(to: range.location)
      guard !before.allSatisfy(\.isWhitespace) else { return }
      stray = (range, mention.text)
      stop.pointee = true
    }
    guard let stray else { return false }
    let caret = selectedRange()
    replace(stray.range, with: attributed([.text(stray.text)]))
    let moved = caret.location > stray.range.location ? stray.text.utf16.count - stray.range.length : 0
    setSelectedRange(NSRange(location: caret.location + moved, length: caret.length))
    return true
  }

  /// Nil while text is selected.
  private var textBeforeCaret: String? {
    let caret = selectedRange()
    return caret.length == 0 ? (string as NSString).substring(to: caret.location) : nil
  }

  override func setSelectedRanges(
    _ ranges: [NSValue], affinity: NSSelectionAffinity, stillSelecting: Bool
  ) {
    super.setSelectedRanges(ranges, affinity: affinity, stillSelecting: stillSelecting)
    if !isChanging { model?.completion.movedCaret(before: textBeforeCaret) }
  }

  /// Or what is typed after a chip would be like it.
  override var typingAttributes: [NSAttributedString.Key: Any] {
    get { super.typingAttributes }
    set { super.typingAttributes = Self.attributes }
  }

  /// The window's own is the page's too.
  override var undoManager: UndoManager? { ownUndoManager }

  /// The window would take these from the menu, for its own.
  @objc func undo(_ sender: Any?) { ownUndoManager.undo() }

  @objc func redo(_ sender: Any?) { ownUndoManager.redo() }

  // MARK: Keys

  private enum Key {
    static let enter: Set<UInt16> = [36, 76]
    static let tab: UInt16 = 48
    static let space: UInt16 = 49
    static let escape: UInt16 = 53
    static let down: UInt16 = 125
    static let up: UInt16 = 126
  }

  override func keyDown(with event: NSEvent) {
    // The input method has the keys until its text is settled.
    if hasMarkedText() || !(takesInMenu(event) || takesEnter(event) || takesTab(event)) { super.keyDown(with: event) }
  }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    guard window?.firstResponder === self, !hasMarkedText() else { return super.performKeyEquivalent(with: event) }
    return Key.enter.contains(event.keyCode) && takesEnter(event) || super.performKeyEquivalent(with: event)
  }

  private func takesInMenu(_ event: NSEvent) -> Bool {
    guard let completion = model?.completion, let trigger = completion.trigger, event.heldKeys.isEmpty else {
      return false
    }
    switch event.keyCode {
    case Key.escape: completion.dismiss()
    case Key.space:
      // A name typed in full needs no picking.
      guard let named = completion.suggestions.first(where: { $0.mention.text == trigger.typed }) else { return false }
      pick(named)
    case Key.down where completion.picked != nil: completion.move(by: 1)
    case Key.up where completion.picked != nil: completion.move(by: -1)
    default:
      guard event.keyCode == Key.tab || Key.enter.contains(event.keyCode), let picked = completion.picked else {
        return false
      }
      pick(picked)
    }
    return true
  }

  /// Sends the message, or breaks the line.
  private func takesEnter(_ event: NSEvent) -> Bool {
    guard Key.enter.contains(event.keyCode), isEditable, let model else { return false }
    let keys = event.heldKeys
    let isSend =
      !keys.contains(.shift)
      && (model.preferences.sendKey == .enter || !keys.isDisjoint(with: [.command, .control]))
    if isSend { model.send() } else { insertText("\n", replacementRange: selectedRange()) }
    return true
  }

  /// Sends the message the other way while a turn runs, but not from the menu, where Tab picks. Otherwise it goes on to
  /// the next control.
  private func takesTab(_ event: NSEvent) -> Bool {
    guard event.keyCode == Key.tab, event.heldKeys.isEmpty, isEditable, composer?.state.running == true,
      let model, model.completion.trigger == nil
    else { return false }
    return model.send(other: true)
  }

  override func insertTab(_ sender: Any?) { window?.selectNextKeyView(self) }

  override func insertBacktab(_ sender: Any?) { window?.selectPreviousKeyView(self) }

  /// The system's list of words, which Escape opens.
  override func complete(_ sender: Any?) {}

  override func becomeFirstResponder() -> Bool {
    let isFirst = super.becomeFirstResponder()
    if isFirst {
      model?.tookKeyboard()
      onChange()
    }
    return isFirst
  }

  override func resignFirstResponder() -> Bool {
    let resigns = super.resignFirstResponder()
    if resigns {
      model?.completion.close()
      // Until this is done, it is still the first.
      Task {
        self.onChange()
        self.model?.passKeyboard()
      }
    }
    return resigns
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    guard window != nil else { return }
    // Once it has its size.
    Task {
      self.scrollRangeToVisible(self.selectedRange())
      self.takeKeyboardIfWanted()
      self.model?.passKeyboard()
    }
  }

  // MARK: Copies, pastes and drops

  override var readablePasteboardTypes: [NSPasteboard.PasteboardType] { [.string] }

  override var writablePasteboardTypes: [NSPasteboard.PasteboardType] { [.string] }

  override var acceptableDragTypes: [NSPasteboard.PasteboardType] { [.string] + PasteboardFiles.types }

  override func writeSelection(to pasteboard: NSPasteboard, type: NSPasteboard.PasteboardType) -> Bool {
    guard type == .string else { return false }
    return pasteboard.setString(PromptText.format(parts(in: selectedRange())), forType: .string)
  }

  override func readSelection(from pasteboard: NSPasteboard, type: NSPasteboard.PasteboardType) -> Bool {
    guard type == .string, let text = pasteboard.string(forType: .string) else { return false }
    insert(text)
    return true
  }

  override func paste(_ sender: Any?) {
    let files = PasteboardFiles.pasted(from: .general)
    if files.isEmpty { super.paste(sender) } else { model?.add(files) }
  }

  override func pasteAsPlainText(_ sender: Any?) { paste(sender) }

  override func pasteAsRichText(_ sender: Any?) { paste(sender) }

  override func validateUserInterfaceItem(_ item: any NSValidatedUserInterfaceItem) -> Bool {
    switch item.action {
    case #selector(undo): isEditable && ownUndoManager.canUndo
    case #selector(redo): isEditable && ownUndoManager.canRedo
    case #selector(paste) where isEditable && PasteboardFiles.has(.general): true
    default: super.validateUserInterfaceItem(item)
    }
  }

  /// The system's has the fonts and more, which a message has not.
  override func menu(for event: NSEvent) -> NSMenu? {
    let s = language.strings
    let menu = NSMenu()
    menu.addItem(withTitle: s.menu.cut, action: #selector(cut), keyEquivalent: "")
    menu.addItem(withTitle: s.common.copy, action: #selector(copy(_:)), keyEquivalent: "")
    menu.addItem(withTitle: s.menu.paste, action: #selector(paste), keyEquivalent: "")
    return menu
  }

  override func draggingEntered(_ sender: any NSDraggingInfo) -> NSDragOperation {
    PasteboardFiles.has(sender.draggingPasteboard)
      ? model?.dragged(sender.draggingPasteboard) ?? [] : super.draggingEntered(sender)
  }

  override func draggingUpdated(_ sender: any NSDraggingInfo) -> NSDragOperation {
    PasteboardFiles.has(sender.draggingPasteboard)
      ? model?.dragged(sender.draggingPasteboard) ?? [] : super.draggingUpdated(sender)
  }

  override func draggingExited(_ sender: (any NSDraggingInfo)?) {
    model?.isDropTarget = false
    super.draggingExited(sender)
  }

  override func draggingEnded(_ sender: any NSDraggingInfo) {
    model?.isDropTarget = false
    super.draggingEnded(sender)
  }

  /// A text view itself turns down what it can't read as text.
  override func prepareForDragOperation(_ sender: any NSDraggingInfo) -> Bool {
    PasteboardFiles.has(sender.draggingPasteboard) || super.prepareForDragOperation(sender)
  }

  override func performDragOperation(_ sender: any NSDraggingInfo) -> Bool {
    PasteboardFiles.has(sender.draggingPasteboard)
      ? model?.drop(sender.draggingPasteboard) ?? false : super.performDragOperation(sender)
  }

  // MARK: Size and drawing

  override var textContainerOrigin: NSPoint { NSPoint(x: Self.margins.left, y: Self.margins.top) }

  /// Of all the text in a box as wide as `width`.
  func height(inWidth width: CGFloat) -> CGFloat {
    guard let textContainer, let layoutManager else { return 0 }
    fit(width)
    layoutManager.ensureLayout(for: textContainer)
    var height = layoutManager.usedRect(for: textContainer).height
    if string.isEmpty { height = max(height, placeholderHeight) }
    return (height + Self.margins.top + Self.margins.bottom).rounded(.up)
  }

  private func fit(_ width: CGFloat) {
    // Without a width yet there is no room for a line. All of a long text would be laid out then, a letter a line.
    let height = width > 0 ? CGFloat.greatestFiniteMagnitude : 1
    let size = NSSize(width: max(width - Self.margins.left - Self.margins.right, 1), height: height)
    if textContainer?.size != size { textContainer?.size = size }
  }

  override func setFrameSize(_ size: NSSize) {
    super.setFrameSize(size)
    fit(size.width)
  }

  private func resized() {
    enclosingScrollView?.invalidateIntrinsicContentSize()
  }

  private var shownPlaceholder: NSAttributedString {
    let color: [NSAttributedString.Key: Any] = [.foregroundColor: NSColor(Flexoki.tx2)]
    return NSAttributedString(string: placeholder, attributes: Self.attributes.merging(color) { $1 })
  }

  private var placeholderHeight: CGFloat {
    let size = NSSize(width: textContainer?.size.width ?? 0, height: .greatestFiniteMagnitude)
    return shownPlaceholder.boundingRect(with: size, options: .usesLineFragmentOrigin).height
  }

  override func draw(_ dirtyRect: NSRect) {
    super.draw(dirtyRect)
    guard string.isEmpty, let width = textContainer?.size.width else { return }
    // Text drawn by itself is at the bottom of its line, and that of the layout manager in the middle.
    let raise = Self.lineHeight + Self.textFont.descender - Self.baseline
    shownPlaceholder.draw(
      with: NSRect(x: Self.margins.left, y: Self.margins.top - raise, width: width, height: bounds.height),
      options: .usesLineFragmentOrigin)
  }
}

extension PromptTextView: @MainActor NSLayoutManagerDelegate {
  /// Every line is as high, also with a chip or a font for other letters in it.
  func layoutManager(
    _ layoutManager: NSLayoutManager, shouldSetLineFragmentRect rect: UnsafeMutablePointer<NSRect>,
    lineFragmentUsedRect used: UnsafeMutablePointer<NSRect>, baselineOffset: UnsafeMutablePointer<CGFloat>,
    in textContainer: NSTextContainer, forGlyphRange glyphs: NSRange
  ) -> Bool {
    rect.pointee.size.height = Self.lineHeight
    used.pointee.size.height = Self.lineHeight
    baselineOffset.pointee = Self.baseline
    return true
  }
}

extension NSTextView {
  /// Grows with its text, looks like the page, and keeps what is typed.
  func setUpAsTextBox() {
    drawsBackground = false
    isVerticallyResizable = true
    autoresizingMask = .width
    maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)
    textContainer?.lineFragmentPadding = 0
    insertionPointColor = NSColor(Flexoki.tx)
    importsGraphics = false
    usesFontPanel = false
    allowsUndo = true
    // What is written to an agent is often code, which these would change.
    isAutomaticQuoteSubstitutionEnabled = false
    isAutomaticDashSubstitutionEnabled = false
    isAutomaticTextReplacementEnabled = false
    isAutomaticSpellingCorrectionEnabled = false
    isAutomaticLinkDetectionEnabled = false
    isAutomaticDataDetectionEnabled = false
    isAutomaticTextCompletionEnabled = false
    isContinuousSpellCheckingEnabled = false
    isGrammarCheckingEnabled = false
    smartInsertDeleteEnabled = false
    inlinePredictionType = .no
  }
}

extension NSEvent {
  var heldKeys: ModifierFlags { modifierFlags.intersection([.command, .control, .option, .shift]) }

  var isReturn: Bool { specialKey == .carriageReturn || specialKey == .enter }
}

/// `PromptTextView`, as high as its text until it scrolls.
struct PromptEditor: NSViewRepresentable {
  let model: ComposerModel
  let composer: WindowFrame.Composer
  @Binding var text: String
  @Binding var isFocused: Bool

  func makeNSView(context: Context) -> NSScrollView {
    let scrollView = NSScrollView()
    scrollView.drawsBackground = false
    scrollView.hasVerticalScroller = true
    scrollView.scrollerStyle = .overlay
    scrollView.verticalScrollElasticity = .none
    scrollView.automaticallyAdjustsContentInsets = false
    let (text, isFocused) = ($text, $isFocused)
    let textView = PromptTextView.make(model: model, composer: composer) { [weak scrollView] in
      guard let textView = scrollView?.documentView as? PromptTextView else { return }
      text.wrappedValue = textView.message
      isFocused.wrappedValue = textView.window?.firstResponder === textView
    }
    scrollView.documentView = textView
    return scrollView
  }

  func updateNSView(_ scrollView: NSScrollView, context: Context) {
    guard let textView = scrollView.documentView as? PromptTextView else { return }
    textView.placeholder = composer.state.placeholder(in: model.preferences.language)
    textView.update(composer)
    // Not while the view is being updated.
    let message = textView.message
    if text != message { Task { text = message } }
  }

  func sizeThatFits(_ proposal: ProposedViewSize, nsView scrollView: NSScrollView, context: Context) -> CGSize? {
    guard let width = proposal.width, width.isFinite, width > 0,
      let textView = scrollView.documentView as? PromptTextView
    else { return nil }
    let least = composer.state.variant == .reply ? 44.0 : 72.0
    return CGSize(width: width, height: min(max(textView.height(inWidth: width), least), 220))
  }
}
