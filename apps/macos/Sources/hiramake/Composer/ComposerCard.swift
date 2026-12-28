import HiramakeCore
import SwiftUI

/// Where a message is written: its files, its text, and below them what the turn runs with. Files come in through the
/// button, a drop anywhere on the card, or a paste. While a turn runs, a tab on it has the other way to send.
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
    let language = model.preferences.language
    let state = composer.state
    VStack(spacing: 0) {
      VStack(spacing: 0) {
        // The menu for `@` and `/` lies over it, and has the Tab key.
        if state.running && state.canSend(text) && model.completion.trigger == nil {
          FollowUpTab(followUp: model.preferences.followUp.other) { model.send(other: true) }
        }
      }
      .frame(maxWidth: .infinity, alignment: .trailing)
      .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { model.tabHeight = $0 }
      card(state, in: language)
    }
    .foregroundStyle(Flexoki.tx)
    .accessibilityElement(children: .contain)
    .accessibilityLabel(language.strings.composer.inputLabel)
  }

  private func card(_ state: ComposerState, in language: AppLanguage) -> some View {
    let s = language.strings
    return VStack(spacing: 0) {
      if !state.draft.attachments.isEmpty { AttachmentTray(model: model, state: state) }
      PromptEditor(model: model, composer: composer, text: $text, isFocused: $isFocused)
        .opacity(state.sending ? 0.6 : 1)
      HStack(spacing: 4) {
        AttachButton(action: model.pickFiles).disabled(!state.takesFiles)
        Spacer(minLength: 0)
        if let context = state.context {
          ContextRing(context: context, canCompact: state.canCompact) { model.perform(.compact) }
        }
        ModelPicker(label: s.composer.model, menu: state.modelMenu) {
          switch $0 {
          case .model(let provider, let value): model.perform(.pickModel(provider, value))
          case .effort(let value): model.perform(.pickEffort(value))
          case .none: break
          }
        }
        if state.running {
          Elapsed(state: state).padding(.horizontal, 4)
          // Sending takes the place of stopping while there is something to send.
          if state.isEmpty(text) {
            StopButton(isBusy: state.interrupting) { model.perform(.interrupt) }
              .disabled(!state.connected || state.interrupting)
              .overlay { RunningRing() }
          } else {
            SendButton(label: model.preferences.followUp.title(in: language), isBusy: state.sending) { model.send() }
              .disabled(!state.canSend(text))
              .overlay { RunningRing() }
          }
        } else {
          SendButton(label: s.common.send, isBusy: state.sending) { model.send() }.disabled(!state.canSend(text))
        }
      }
      .padding([.horizontal, .bottom], 8)
    }
    .background {
      RoundedRectangle(cornerRadius: 16)
        .fill(Flexoki.bg2)
        .strokeBorder(border)
        .shadow(color: .black.opacity(0.06), radius: 1.5, y: 1)
        .animation(.easeOut(duration: 0.15), value: border)
    }
  }

  private var border: Color {
    model.isDropTarget ? Flexoki.cy : isFocused ? Flexoki.ui3 : Flexoki.ui2
  }
}

private struct AttachButton: View {
  @Environment(Preferences.self) private var preferences
  let action: () -> Void

  var body: some View {
    let label = preferences.language.strings.composer.attachFiles
    Button(action: action) { PageIcon.plus.image(size: 18) }
      .buttonStyle(RoundButtonStyle(tone: .quiet))
      .accessibilityLabel(label)
      .help(label)
  }
}

private struct SendButton: View {
  let label: String
  let isBusy: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) { PageIcon.arrowUp.image().modifier(Arriving()) }
      .buttonStyle(RoundButtonStyle(tone: .strong))
      .modifier(Pulsing(isOn: isBusy))
      .accessibilityLabel(label)
      .help(label)
  }
}

private struct StopButton: View {
  @Environment(Preferences.self) private var preferences
  let isBusy: Bool
  let action: () -> Void

  var body: some View {
    let label = preferences.language.strings.composer.interrupt
    Button(action: action) {
      RoundedRectangle(cornerRadius: 2).frame(width: 10, height: 10).modifier(Arriving())
    }
    .buttonStyle(RoundButtonStyle(tone: .strong))
    .modifier(Pulsing(isOn: isBusy))
    .accessibilityLabel(label)
    .help(label)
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
