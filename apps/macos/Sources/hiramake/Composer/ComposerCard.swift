import HiramakeCore
import SwiftUI

/// Where a message is written: its files, its text, and below them what the turn runs with. Files come in through the
/// button, a drop anywhere on the card, or a paste.
struct ComposerCard: View {
  let model: ComposerModel
  let composer: WindowFrame.Composer
  /// What is in the text box, which the page may not have yet.
  @State private var text: String
  @State private var isFocused = false

  init(model: ComposerModel, composer: WindowFrame.Composer) {
    self.model = model
    self.composer = composer
    _text = State(initialValue: composer.state.draft.text)
  }

  var body: some View {
    let state = composer.state
    VStack(spacing: 0) {
      if !state.draft.attachments.isEmpty { AttachmentTray(model: model, state: state) }
      PromptEditor(model: model, composer: composer, text: $text, isFocused: $isFocused)
        .opacity(state.sending ? 0.6 : 1)
      HStack(spacing: 4) {
        AttachButton(action: model.pickFiles).disabled(!state.takesFiles)
        Spacer(minLength: 0)
        ModelPicker(label: "モデル", menu: state.modelMenu) {
          switch $0 {
          case .model(let provider, let value): model.perform(.pickModel(provider, value))
          case .effort(let value): model.perform(.pickEffort(value))
          case .none: break
          }
        }
        if state.running {
          StopButton(isBusy: state.interrupting) { model.perform(.interrupt) }
            .disabled(!state.connected || state.interrupting)
        } else {
          SendButton(isBusy: state.sending, action: model.send).disabled(!state.canSend(text))
        }
      }
      .padding([.horizontal, .bottom], 8)
    }
    .foregroundStyle(Flexoki.tx)
    .background {
      RoundedRectangle(cornerRadius: 16)
        .fill(Flexoki.bg2)
        .strokeBorder(border)
        .shadow(color: .black.opacity(0.06), radius: 1.5, y: 1)
        .animation(.easeOut(duration: 0.15), value: border)
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel("メッセージの入力欄")
  }

  private var border: Color {
    model.isDropTarget ? Flexoki.bl : isFocused ? Flexoki.ui3 : Flexoki.ui2
  }
}

private struct AttachButton: View {
  let action: () -> Void

  var body: some View {
    Button(action: action) { TablerIcon.plus.image(size: 18) }
      .buttonStyle(RoundButtonStyle(tone: .quiet))
      .accessibilityLabel("ファイルを添付")
      .help("ファイルを添付")
  }
}

private struct SendButton: View {
  let isBusy: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) { TablerIcon.arrowUp.image().modifier(Arriving()) }
      .buttonStyle(RoundButtonStyle(tone: .strong))
      .modifier(Pulsing(isOn: isBusy))
      .accessibilityLabel("送信")
      .help("送信")
  }
}

private struct StopButton: View {
  let isBusy: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      RoundedRectangle(cornerRadius: 2).frame(width: 10, height: 10).modifier(Arriving())
    }
    .buttonStyle(RoundButtonStyle(tone: .strong))
    .modifier(Pulsing(isOn: isBusy))
    .accessibilityLabel("中断")
    .help("中断")
  }
}

/// Fades an icon in, as sending and interrupting take each other's place.
private struct Arriving: ViewModifier {
  @State private var isThere = false
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  func body(content: Content) -> some View {
    content
      .opacity(isThere ? 1 : 0)
      .blur(radius: isThere || reduceMotion ? 0 : 2)
      .onAppear { withAnimation(.easeInOut(duration: 0.25)) { isThere = true } }
  }
}

/// Something is on its way.
struct Pulsing: ViewModifier {
  let isOn: Bool
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  func body(content: Content) -> some View {
    content.phaseAnimator(isOn && !reduceMotion ? [1, 0.5] : [1]) {
      $0.opacity($1)
    } animation: { _ in
      .easeInOut(duration: 1)
    }
  }
}

private struct RoundButtonStyle: ButtonStyle {
  enum Tone { case quiet, strong }

  let tone: Tone

  func makeBody(configuration: Configuration) -> some View { Round(tone: tone, configuration: configuration) }

  private struct Round: View {
    let tone: Tone
    let configuration: Configuration
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isHovered = false

    var body: some View {
      let isLit = isHovered && isEnabled
      configuration.label
        .foregroundStyle(tone == .quiet ? Flexoki.tx : isEnabled ? Flexoki.bg : Flexoki.tx2)
        .frame(width: 28, height: 28)
        .background(ground(isLit: isLit), in: .circle)
        .contentShape(.circle)
        .opacity(tone == .quiet ? (isEnabled ? 1 : 0.45) : (isLit ? 0.85 : 1))
        .scaleEffect(configuration.isPressed && !reduceMotion ? 0.95 : 1)
        .animation(.easeOut(duration: configuration.isPressed ? 0.08 : 0.15), value: configuration.isPressed)
        .animation(.easeOut(duration: isHovered ? 0.12 : 0.2), value: isHovered)
        .onHover { isHovered = $0 }
    }

    private func ground(isLit: Bool) -> Color {
      switch tone {
      case .quiet: isLit ? Flexoki.ui2 : Flexoki.ui
      case .strong: isEnabled ? Flexoki.tx : Flexoki.ui2
      }
    }
  }
}
