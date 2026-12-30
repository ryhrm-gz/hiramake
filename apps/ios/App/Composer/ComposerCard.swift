import HiramakeCore
import SwiftUI

/// Where a message is written: its files, its text, and below them what the turn runs with.
struct ComposerCard: View {
  let model: ComposerModel
  let composer: WindowFrame.Composer
  /// What is in the text box, which the page may not have yet.
  @State private var text: String

  init(model: ComposerModel, composer: WindowFrame.Composer) {
    self.model = model
    self.composer = composer
    _text = State(initialValue: composer.state.draft.text)
  }

  var body: some View {
    let state = composer.state
    let s = model.preferences.language.strings
    VStack(spacing: 0) {
      if !state.draft.attachments.isEmpty { AttachmentTray(model: model, state: state) }
      PromptEditor(model: model, composer: composer, text: $text).opacity(state.sending ? 0.6 : 1)
      HStack(spacing: 8) {
        AttachButton(add: model.add).disabled(!state.takesFiles)
        ModelButton(label: s.composer.model, menu: state.modelMenu) {
          switch $0 {
          case .model(let provider, let value): model.perform(.pickModel(provider, value))
          case .effort(let value): model.perform(.pickEffort(value))
          case .none: break
          }
        }
        Spacer(minLength: 0)
        if let context = state.context {
          ContextRing(context: context, canCompact: state.canCompact) { model.perform(.compact) }
        }
        if state.running { Elapsed(state: state) }
        MainButton(model: model, state: state, text: text)
      }
      .padding([.horizontal, .bottom], 10)
    }
    .foregroundStyle(Flexoki.tx)
    .background {
      RoundedRectangle(cornerRadius: 20).fill(Flexoki.bg2).strokeBorder(Flexoki.ui2)
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel(s.composer.inputLabel)
  }
}

/// Sends, or stops the turn that runs while there is nothing to send. Held down during a turn, it has the other way for
/// a message to go.
private struct MainButton: View {
  let model: ComposerModel
  let state: ComposerState
  let text: String

  var body: some View {
    let language = model.preferences.language
    let s = language.strings
    let followUp = model.preferences.followUp
    Group {
      if !state.running {
        Button {
          model.send()
        } label: {
          arrow
        }
        .accessibilityLabel(s.common.send)
        .disabled(!state.canSend(text))
      } else if state.isEmpty(text) {
        Button {
          model.perform(.interrupt)
        } label: {
          RoundLabel(tone: .strong) { RoundedRectangle(cornerRadius: 2).frame(width: 12, height: 12) }
        }
        .modifier(Pulsing(isOn: state.interrupting))
        .accessibilityLabel(s.composer.interrupt)
        .disabled(!state.connected || state.interrupting)
      } else {
        Menu {
          ForEach([followUp, followUp.other]) { way in
            Button(way.title(in: language)) { model.send(other: way != followUp) }
          }
        } label: {
          arrow
        } primaryAction: {
          model.send()
        }
        .menuOrder(.fixed)
        .accessibilityLabel(followUp.title(in: language))
        .disabled(!state.canSend(text))
      }
    }
    .overlay { if state.running { RunningRing().frame(width: 40, height: 40) } }
    .sensoryFeedback(.impact(weight: .light), trigger: state.sending) { $1 }
  }

  private var arrow: some View {
    RoundLabel(tone: .strong) { PageIcon.arrowUp.image(size: 20) }.modifier(Pulsing(isOn: state.sending))
  }
}

/// The look of the card's round buttons.
struct RoundLabel<Content: View>: View {
  enum Tone { case quiet, strong }

  let tone: Tone
  @ViewBuilder let content: Content
  @Environment(\.isEnabled) private var isEnabled

  var body: some View {
    content
      .foregroundStyle(tone == .quiet ? (isEnabled ? Flexoki.tx : Flexoki.tx3) : isEnabled ? Flexoki.bg : Flexoki.tx2)
      .frame(width: 34, height: 34)
      .background(tone == .quiet ? Flexoki.ui : isEnabled ? Flexoki.tx : Flexoki.ui2, in: .circle)
      .contentShape(.circle)
  }
}

/// How long the turn has run.
private struct Elapsed: View {
  @Environment(Preferences.self) private var preferences
  let state: ComposerState

  var body: some View {
    TimelineView(.periodic(from: .now, by: 1)) { context in
      Text(state.elapsed(at: context.date) ?? "")
        .font(.footnote)
        .monospacedDigit()
        .foregroundStyle(Flexoki.tx2)
        .fixedSize()
    }
    .padding(.trailing, 4)
    .accessibilityLabel(preferences.language.strings.composer.elapsed)
  }
}

/// The files of the message. A press on an image shows it large.
private struct AttachmentTray: View {
  let model: ComposerModel
  let state: ComposerState
  @State private var enlarged: Enlarged?

  private struct Enlarged: Identifiable {
    let id: String
    let name: String
    let image: CGImage
  }

  var body: some View {
    let s = model.preferences.language.strings.composer
    ScrollView(.horizontal) {
      HStack(spacing: 8) {
        ForEach(state.draft.attachments) { file in
          let image = model.uploads.image(file.key)
          tile(file, image)
            .opacity(file.attachment == nil ? 0.6 : 1)
            .overlay(alignment: .topTrailing) {
              if !state.sending {
                Button {
                  model.remove(file)
                } label: {
                  PageIcon.close.image(size: 12)
                    .foregroundStyle(Flexoki.bg)
                    .frame(width: 20, height: 20)
                    .background(Flexoki.tx, in: .circle)
                    // Room for the finger.
                    .padding(6)
                    .contentShape(.rect)
                }
                .offset(x: 10, y: -10)
                .accessibilityLabel(s.removeAttachment(name: file.name))
              }
            }
        }
      }
      .padding(.horizontal, 12)
      .padding(.top, 12)
    }
    .scrollIndicators(.hidden)
    .fullScreenCover(item: $enlarged) { EnlargedImage(name: $0.name, image: $0.image) }
    .accessibilityLabel(s.attachments)
  }

  @ViewBuilder private func tile(_ file: ComposerState.Draft.File, _ image: CGImage?) -> some View {
    let s = model.preferences.language.strings.composer
    if let image {
      Button {
        enlarged = Enlarged(id: file.key, name: file.name, image: image)
      } label: {
        Image(decorative: image, scale: 1).resizable().scaledToFill()
          .frame(width: 56, height: 56)
          .clipShape(.rect(cornerRadius: 10))
          .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Flexoki.ui2) }
      }
      .accessibilityLabel(s.enlargeImage(name: file.name))
    } else {
      HStack(spacing: 8) {
        if file.attachment == nil {
          LoadingIcon().accessibilityLabel(s.uploading)
        } else {
          PageIcon.file.image(size: 16).foregroundStyle(Flexoki.tx2)
        }
        Text(file.name).font(.footnote).lineLimit(1).truncationMode(.middle).frame(maxWidth: 160)
      }
      .padding(.horizontal, 12)
      .frame(height: 56)
      .background(Flexoki.ui, in: .rect(cornerRadius: 10))
    }
  }
}

private struct EnlargedImage: View {
  @Environment(\.dismiss) private var dismiss
  @Environment(Preferences.self) private var preferences
  let name: String
  let image: CGImage

  var body: some View {
    Image(image, scale: 1, label: Text(name)).resizable().scaledToFit()
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(Flexoki.bg.ignoresSafeArea())
      .onTapGesture { dismiss() }
      .overlay(alignment: .topTrailing) {
        IconButton(label: preferences.language.strings.composer.closeEnlargedImage(name: name), icon: .close) {
          dismiss()
        }
        .padding(8)
      }
  }
}
