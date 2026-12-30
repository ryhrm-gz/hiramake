import HiramakeCore
import SwiftUI

/// Shows the form for a comment on a passage of the page, for as long as the page has it.
struct CommentSheet: ViewModifier {
  @Environment(AppModel.self) private var app
  @State private var shown: Shown?

  private struct Shown: Identifiable { let id: String }

  func body(content: Content) -> some View {
    let frame = app.frame
    content
      .onChange(of: frame.commentForms.keys.sorted().first) { _, id in shown = id.map(Shown.init) }
      .sheet(item: $shown) { form in
        // It is there a moment longer than the page has the form.
        if let state = frame.commentForms[form.id] {
          CommentForm(state: state) { frame.perform(.submitComment(id: form.id, $0, send: $1)) }
            .onDisappear {
              if frame.commentForms[form.id] != nil { frame.perform(.closeCommentForm(id: form.id)) }
            }
        }
      }
  }
}

private struct CommentForm: View {
  @Environment(Preferences.self) private var preferences
  let state: CommentFormState
  /// The comment, and whether to send it at once.
  let onSubmit: (String, Bool) -> Void
  @State private var text = ""
  @FocusState private var isTyping: Bool

  var body: some View {
    let s = preferences.language.strings
    let isEmpty = text.allSatisfy(\.isWhitespace)
    SheetFrame(title: s.comment.inputLabel) {
      VStack(alignment: .leading, spacing: 16) {
        Text(state.passage)
          .font(.footnote)
          .lineLimit(3)
          .foregroundStyle(Flexoki.tx2)
          .padding(.leading, 12)
          .overlay(alignment: .leading) { Flexoki.ui3.frame(width: 2) }
        TextField(s.comment.inputLabel, text: $text, prompt: Text(s.comment.placeholder), axis: .vertical)
          .lineLimit(3...8)
          .focused($isTyping)
        Spacer(minLength: 0)
        HStack(spacing: 12) {
          // Without a comment the passage can only be quoted.
          Button(s.comment.add) { onSubmit(text, false) }.buttonStyle(WideButtonStyle(isQuiet: state.canSend))
          if state.canSend {
            Button(s.common.send) { onSubmit(text, true) }.buttonStyle(WideButtonStyle()).disabled(isEmpty)
          }
        }
      }
      .padding(20)
      .background(Flexoki.bg.ignoresSafeArea())
    }
    .foregroundStyle(Flexoki.tx)
    .presentationDetents([.medium])
    .interactiveDismissDisabled(!isEmpty)
    .onAppear { isTyping = true }
  }
}
