import HiramakeCore
import SwiftUI

/// A text box for commands and prompts, as high as its text, which the keyboard does not change while it is typed.
struct PlainTextBox: UIViewRepresentable {
  let text: String
  let label: String
  var placeholder = ""
  var minHeight = 44.0
  /// The variables that are marked in the text.
  var variables: [PromptVariable] = []
  let onChange: (String) -> Void
  var onFocus: (PlainTextView) -> Void = { _ in }
  /// The user turns to something else.
  let onEnd: () -> Void

  func makeUIView(context: Context) -> PlainTextView { PlainTextView() }

  func updateUIView(_ view: PlainTextView, context: Context) {
    view.accessibilityLabel = label
    view.placeholder.text = placeholder
    view.variables = variables
    view.onChange = onChange
    view.onFocus = onFocus
    view.onEnd = onEnd
    view.show(text)
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView view: PlainTextView, context: Context) -> CGSize? {
    guard let width = proposal.width, width.isFinite, width > 0 else { return nil }
    let limit = CGSize(width: width, height: .greatestFiniteMagnitude)
    let height = max(view.sizeThatFits(limit).height, view.text.isEmpty ? view.placeholder.sizeThatFits(limit).height : 0)
    return CGSize(width: width, height: max(minHeight, height.rounded(.up)))
  }
}

final class PlainTextView: UITextView, UITextViewDelegate {
  private static let attributes: [NSAttributedString.Key: Any] = [
    .font: UIFont.monospacedSystemFont(ofSize: 14, weight: .regular), .foregroundColor: UIColor(Flexoki.tx),
  ]

  let placeholder = UILabel()
  var variables: [PromptVariable] = [] { didSet { if variables != oldValue { markVariables() } } }
  var onChange: (String) -> Void = { _ in }
  var onFocus: (PlainTextView) -> Void = { _ in }
  var onEnd: () -> Void = {}

  init() {
    super.init(frame: .zero, textContainer: nil)
    delegate = self
    isScrollEnabled = false
    backgroundColor = .clear
    tintColor = UIColor(Flexoki.cy)
    textContainerInset = .zero
    textContainer.lineFragmentPadding = 0
    typingAttributes = Self.attributes
    autocapitalizationType = .none
    autocorrectionType = .no
    spellCheckingType = .no
    smartQuotesType = .no
    smartDashesType = .no
    smartInsertDeleteType = .no
    inlinePredictionType = .no
    writingToolsBehavior = .none
    placeholder.font = Self.attributes[.font] as? UIFont
    placeholder.textColor = UIColor(Flexoki.tx3)
    placeholder.numberOfLines = 0
    placeholder.isAccessibilityElement = false
    addSubview(placeholder)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  override func layoutSubviews() {
    super.layoutSubviews()
    placeholder.frame.size = placeholder.sizeThatFits(CGSize(width: bounds.width, height: .greatestFiniteMagnitude))
  }

  /// Takes a text that was not typed here, as after a reset.
  func show(_ next: String) {
    if text != next {
      attributedText = NSAttributedString(string: next, attributes: Self.attributes)
      undoManager?.removeAllActions(withTarget: textStorage)
      markVariables()
    }
    placeholder.isHidden = !next.isEmpty
  }

  func textViewDidChange(_ textView: UITextView) {
    placeholder.isHidden = !text.isEmpty
    // Not into what an input method still has to convert.
    if markedTextRange == nil { markVariables() }
    onChange(text)
  }

  func textViewDidBeginEditing(_ textView: UITextView) { onFocus(self) }

  func textViewDidEndEditing(_ textView: UITextView) { onEnd() }

  private func markVariables() {
    textStorage.beginEditing()
    textStorage.setAttributes(Self.attributes, range: NSRange(location: 0, length: textStorage.length))
    for range in PromptVariable.ranges(of: variables, in: text) {
      textStorage.addAttributes(
        [.backgroundColor: UIColor(Flexoki.cyBg), .foregroundColor: UIColor(Flexoki.cyTx)], range: range)
    }
    textStorage.endEditing()
    typingAttributes = Self.attributes
  }
}
