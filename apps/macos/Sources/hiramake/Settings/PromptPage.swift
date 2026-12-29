import HiramakeCore
import SwiftUI

/// A prompt to edit, or what the user has made of it beside the built-in one.
struct PromptPage: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let prompt: Prompt
  @State private var isComparing = false
  @State private var editors = PromptEditors()

  var body: some View {
    let language = preferences.language
    let setting = store.prompt(prompt)
    Group {
      if isComparing, let custom = setting.used {
        PromptComparison(prompt: prompt, custom: custom)
      } else {
        ScrollView {
          PromptSheet(prompt: prompt, setting: setting, editors: editors)
            .padding(.horizontal, 20)
            .padding(.bottom, 20)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
          if !prompt.variables.isEmpty {
            PromptVariables(prompt: prompt, text: setting.text("text", of: prompt, in: language), editors: editors)
              .background(Flexoki.bg)
          }
        }
      }
    }
    // Beside the scroll view, it would have the toolbar look as if something were under it.
    .safeAreaInset(edge: .top, spacing: 0) {
      PromptHeader(prompt: prompt, isComparing: $isComparing).background(Flexoki.bg)
    }
    .onChange(of: setting.used == nil) { _, isBuiltIn in if isBuiltIn { isComparing = false } }
    .onDisappear { Task { await store.savePrompts() } }
  }
}

/// Which text is sent, and what can be done with it.
private struct PromptHeader: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let prompt: Prompt
  @Binding var isComparing: Bool
  @State private var isResetting = false

  var body: some View {
    let language = preferences.language
    let s = language.strings.prompts
    let setting = store.prompt(prompt)
    HStack(spacing: 10) {
      PromptChoicePicker(prompt: prompt, setting: setting)
      Text(note(on: setting, in: language)).font(.subheadline).foregroundStyle(Flexoki.tx2).lineLimit(1)
      Spacer(minLength: 0)
      Picker(s.mode, selection: $isComparing) {
        Text(s.edit).tag(false)
        Text(s.compare).tag(true)
      }
      .pickerStyle(.segmented)
      .labelsHidden()
      .fixedSize()
      .disabled(setting.used == nil)
      .help(setting.used == nil ? s.compareUnavailable : "")
      Button(s.reset, icon: .refresh) {
        // Only what was written is lost by it.
        if setting.custom == nil { reset() } else { isResetting = true }
      }
      .disabled(setting.isStandard)
      .help(s.resetDescription)
      .confirmationDialog(s.resetConfirm, isPresented: $isResetting) {
        Button(s.reset, role: .destructive, action: reset)
        Button(language.strings.common.cancel, role: .cancel) {}
      } message: {
        Text(s.resetConfirmDescription)
      }
    }
    .padding(.leading, 14)
    .padding(.trailing, 20)
    .padding(.vertical, 12)
  }

  private func note(on setting: PromptSetting, in language: AppLanguage) -> String {
    let s = language.strings.prompts
    return switch setting.choice {
    case nil: s.followsLanguage
    case .builtIn: s.staysInLanguage
    case .custom: ""
    }
  }

  private func reset() {
    store.editPrompt(prompt) { $0 = PromptSetting() }
    Task { await store.savePrompts() }
  }
}

/// As an `OptionPicker`, but the language that the app has too can be picked, for the prompt to stay in it.
private struct PromptChoicePicker: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let prompt: Prompt
  let setting: PromptSetting
  @State private var menu = ListMenu(placement: .init(startsWithButton: true))

  var body: some View {
    let language = preferences.language
    let s = language.strings.prompts
    let current = setting.effectiveChoice(in: language)
    let groups = [AppLanguage.allCases.map(PromptChoice.builtIn), [.custom]]
    GhostPopupButton(popup: menu.popup) {
      menu.toggle(
        groups.map { group in
          group.map {
            ListMenu.Item(
              label: $0.label(in: language), note: $0 == .builtIn(language) ? s.appLanguage : nil, isPicked: $0 == current)
          }
        }
      ) { pick(groups.flatMap(\.self)[$0]) }
    } label: {
      Text(current.label(in: language)).foregroundStyle(setting.choice == nil ? Flexoki.tx2 : Flexoki.tx)
    }
    .fixedSize()
    .accessibilityLabel(s.choiceLabel)
    .accessibilityValue(current.label(in: language))
  }

  private func pick(_ choice: PromptChoice) {
    let language = preferences.language
    store.editPrompt(prompt) { $0.choose(choice, of: prompt, in: language) }
    Task { await store.savePrompts() }
  }
}

/// All of the prompt from top to bottom, as it is sent. What depends on the situation is in a card of its own.
private struct PromptSheet: View {
  let prompt: Prompt
  let setting: PromptSetting
  let editors: PromptEditors

  var body: some View {
    VStack(spacing: 0) {
      ForEach(prompt.sections, id: \.self) { parts in
        if let part = parts.first, parts.count == 1 {
          PromptPartEditor(prompt: prompt, part: part, setting: setting, editors: editors, margin: 14)
        } else {
          SituationCard(prompt: prompt, parts: parts, setting: setting, editors: editors)
            .padding(.horizontal, 10)
        }
      }
    }
    .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Flexoki.ui2) }
  }
}

/// The texts of which the one that fits the situation is sent.
private struct SituationCard: View {
  @Environment(Preferences.self) private var preferences
  let prompt: Prompt
  let parts: [String]
  let setting: PromptSetting
  let editors: PromptEditors
  @State private var picked: String?

  var body: some View {
    let language = preferences.language
    let s = language.strings.prompts
    let part = picked ?? parts[0]
    VStack(alignment: .leading, spacing: 0) {
      VStack(alignment: .leading, spacing: 8) {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Text(PromptSituation(part)?.section(in: language) ?? "").fontWeight(.medium)
          Text(s.oneIsSent).font(.subheadline).foregroundStyle(Flexoki.tx2)
        }
        HStack(spacing: 4) {
          ForEach(parts, id: \.self) { other in
            SituationTab(
              label: PromptSituation(other)?.title(in: language) ?? other, isPicked: other == part,
              isChanged: setting.isChanged(other, of: prompt)
            ) { picked = other }
          }
        }
        .padding(.leading, -8)
        Text(PromptSituation(part)?.description(in: language) ?? "").font(.subheadline).foregroundStyle(Flexoki.tx2)
      }
      .padding(.horizontal, 12)
      .padding(.top, 10)
      PromptPartEditor(prompt: prompt, part: part, setting: setting, editors: editors, margin: 12)
        // Undo must not bring back the text of another.
        .id(part)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Flexoki.bg2, in: .rect(cornerRadius: 10))
    .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Flexoki.ui2) }
  }
}

private struct SituationTab: View {
  @Environment(Preferences.self) private var preferences
  let label: String
  let isPicked: Bool
  /// Marked, as the text of another tab is out of sight.
  let isChanged: Bool
  let onPick: () -> Void
  @State private var isHovered = false

  var body: some View {
    Button(action: onPick) {
      HStack(spacing: 6) {
        Text(label).lineLimit(1)
        if isChanged { Circle().fill(Flexoki.cy).frame(width: 6, height: 6) }
      }
      .foregroundStyle(isPicked ? Flexoki.tx : Flexoki.tx2)
      .padding(.horizontal, 8)
      .frame(height: 26)
      .background(isPicked ? Flexoki.side3 : isHovered ? Flexoki.ui : .clear, in: .rect(cornerRadius: 8))
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .onHover { isHovered = $0 }
    .accessibilityAddTraits(isPicked ? .isSelected : [])
    .accessibilityValue(isChanged ? preferences.language.strings.prompts.changed : "")
  }
}

/// What the parts are called of which only one is sent.
enum PromptSituation: String {
  case prepareConflicted, prepareMerge, prepareLocalMerge, finishPush, finishNoPush

  init?(_ part: String) { self.init(rawValue: part) }

  func section(in language: AppLanguage) -> String {
    let s = language.strings.prompts
    return switch self {
    case .prepareConflicted, .prepareMerge, .prepareLocalMerge: s.prepare
    case .finishPush, .finishNoPush: s.finish
    }
  }

  func title(in language: AppLanguage) -> String {
    let s = language.strings.prompts
    return switch self {
    case .prepareConflicted: s.prepareConflicted
    case .prepareMerge: s.prepareMerge
    case .prepareLocalMerge: s.prepareLocalMerge
    case .finishPush: s.finishPush
    case .finishNoPush: s.finishNoPush
    }
  }

  func description(in language: AppLanguage) -> String {
    let s = language.strings.prompts
    return switch self {
    case .prepareConflicted: s.prepareConflictedDescription
    case .prepareMerge: s.prepareMergeDescription
    case .prepareLocalMerge: s.prepareLocalMergeDescription
    case .finishPush: s.finishPushDescription
    case .finishNoPush: s.finishNoPushDescription
    }
  }
}

/// What can stand in the prompt, each to be inserted with a press, and what becomes of the answer to one that names
/// something.
private struct PromptVariables: View {
  @Environment(Preferences.self) private var preferences
  let prompt: Prompt
  let text: String
  let editors: PromptEditors

  var body: some View {
    let language = preferences.language
    let s = language.strings.prompts
    let isMissing = prompt.variables.contains(.request) && !text.contains(PromptVariable.request.written)
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 14) {
        Text(s.variables)
        ForEach(prompt.variables, id: \.self) { variable in
          Button {
            editors.insert(variable.written)
          } label: {
            HStack(spacing: 6) {
              Text(variable.written)
                .font(.system(size: 11, design: .monospaced))
                .foregroundStyle(Flexoki.cyTx)
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(Flexoki.cyBg, in: .rect(cornerRadius: 5))
              Text(variable.description(in: language))
            }
            .contentShape(.rect)
          }
          .buttonStyle(.plain)
          .help(s.insertVariable(name: variable.written))
        }
      }
      .lineLimit(1)
      if isMissing {
        Text(s.requestMissing(name: PromptVariable.request.written)).foregroundStyle(Flexoki.or)
      } else if let answer = prompt.answerNote(in: language) {
        Text(answer)
      }
    }
    .font(.subheadline)
    .foregroundStyle(Flexoki.tx2)
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, 20)
    .padding(.vertical, 10)
    .overlay(alignment: .top) { Flexoki.ui.frame(height: 1) }
  }
}

extension PromptVariable {
  fileprivate func description(in language: AppLanguage) -> String {
    let s = language.strings.prompts
    return switch self {
    case .branch: s.variableBranch
    case .base: s.variableBase
    case .remote: s.variableRemote
    case .pullRequest: s.variablePullRequest
    case .request: s.variableRequest
    }
  }
}

extension Prompt {
  fileprivate func answerNote(in language: AppLanguage) -> String? {
    switch self {
    case .threadTitle: language.strings.prompts.threadTitleAnswer
    case .branchName: language.strings.prompts.branchNameAnswer
    default: nil
    }
  }
}
