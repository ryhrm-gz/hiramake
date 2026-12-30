import HiramakeCore
import SwiftUI

/// The prompts, each of which opens on a page of its own.
struct PromptsSettings: View {
  @Environment(Preferences.self) private var preferences

  var body: some View {
    let s = preferences.language.strings.prompts
    Section(s.gitSection) { ForEach(Prompt.gitActions) { PromptRow(prompt: $0) } }
    Section(s.generatedSection) { ForEach(Prompt.generated) { PromptRow(prompt: $0) } }
  }
}

private struct PromptRow: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let prompt: Prompt

  var body: some View {
    let language = preferences.language
    NavigationLink {
      PromptPage(prompt: prompt)
    } label: {
      ValueRow(prompt.title(in: language), store.prompt(prompt).effectiveChoice(in: language).label(in: language))
    }
  }
}

extension PromptChoice {
  fileprivate func label(in language: AppLanguage) -> String {
    switch self {
    case .builtIn(let picked): picked.name
    case .custom: language.strings.prompts.custom
    }
  }
}

/// A prompt to edit, or what the user has made of it beside the built-in one.
private struct PromptPage: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let prompt: Prompt
  @State private var isComparing = false
  /// The text box that the user was last in, where a variable goes.
  @State private var editor = LastEditor()

  final class LastEditor { weak var view: PlainTextView? }

  var body: some View {
    let language = preferences.language
    let s = language.strings.prompts
    let setting = store.prompt(prompt)
    Form {
      Group {
        Section {
          Picker(s.choiceLabel, selection: Binding { setting.effectiveChoice(in: language) } set: { pick($0) }) {
            ForEach(AppLanguage.allCases.map(PromptChoice.builtIn) + [.custom], id: \.self) {
              Text($0.label(in: language)).tag($0)
            }
          }
          .tint(Flexoki.tx2)
          if setting.used != nil {
            Picker(s.mode, selection: $isComparing) {
              Text(s.edit).tag(false)
              Text(s.compare).tag(true)
            }
            .pickerStyle(.segmented)
          }
          if !setting.isStandard { Button(s.resetDescription) { Task { await reset(setting) } } }
        }
        if isComparing, let custom = setting.used {
          PromptComparison(prompt: prompt, custom: custom)
        } else {
          ForEach(prompt.parts, id: \.self) { part in
            Section {
              PlainTextBox(
                text: setting.text(part, of: prompt, in: language),
                label: PromptSituation(part)?.title(in: language) ?? prompt.title(in: language),
                placeholder: s.nothingSent, variables: prompt.variables,
                onChange: { next in store.editPrompt(prompt) { $0.edit(part, of: prompt, to: next, in: language) } },
                onFocus: { editor.view = $0 }, onEnd: save)
            } header: {
              if let situation = PromptSituation(part) { Text(situation.title(in: language)) }
            }
          }
          if !prompt.variables.isEmpty { variables(in: setting) }
        }
      }
      .listRowBackground(Flexoki.card)
    }
    .paper()
    .navigationTitle(prompt.title(in: language))
    .navigationBarTitleDisplayMode(.inline)
    .onChange(of: setting.used == nil) { _, isBuiltIn in if isBuiltIn { isComparing = false } }
    .onDisappear(perform: save)
  }

  private func variables(in setting: PromptSetting) -> some View {
    let language = preferences.language
    let s = language.strings.prompts
    let request = PromptVariable.request
    let isMissing =
      prompt.variables.contains(request) && !setting.text("text", of: prompt, in: language).contains(request.written)
    return Section {
      ForEach(prompt.variables, id: \.self) { variable in
        Button {
          guard let view = editor.view, view.window != nil else { return }
          view.becomeFirstResponder()
          view.insertText(variable.written)
        } label: {
          LabeledContent {
            Text(variable.description(in: language))
          } label: {
            Text(variable.written).font(.footnote.monospaced()).foregroundStyle(Flexoki.cyTx)
          }
        }
        .accessibilityHint(s.insertVariable(name: variable.written))
      }
    } header: {
      Text(s.variables)
    } footer: {
      if isMissing { Text(s.requestMissing(name: request.written)).foregroundStyle(Flexoki.orTx) }
    }
  }

  private func pick(_ choice: PromptChoice) {
    let language = preferences.language
    store.editPrompt(prompt) { $0.choose(choice, of: prompt, in: language) }
    save()
  }

  /// Only what was written is lost by it.
  private func reset(_ setting: PromptSetting) async {
    let s = preferences.language.strings.prompts
    if setting.custom != nil {
      guard await Dialogs.confirm(
        s.resetConfirm, s.resetConfirmDescription, action: s.reset, isDestructive: true, in: preferences.language)
      else { return }
    }
    store.editPrompt(prompt) { $0 = PromptSetting() }
    save()
  }

  private func save() { Task { await store.savePrompts() } }
}

/// What the parts are called of which only one is sent.
private enum PromptSituation: String {
  case prepareConflicted, prepareMerge, prepareLocalMerge, finishPush, finishNoPush

  init?(_ part: String) { self.init(rawValue: part) }

  func title(in language: AppLanguage) -> String {
    let s = language.strings.prompts
    return switch self {
    case .prepareConflicted: "\(s.prepare) · \(s.prepareConflicted)"
    case .prepareMerge: "\(s.prepare) · \(s.prepareMerge)"
    case .prepareLocalMerge: "\(s.prepare) · \(s.prepareLocalMerge)"
    case .finishPush: "\(s.finish) · \(s.finishPush)"
    case .finishNoPush: "\(s.finish) · \(s.finishNoPush)"
    }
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

/// What the user's prompt has other than the built-in one that it was made from, as a diff.
private struct PromptComparison: View {
  @Environment(Preferences.self) private var preferences
  let prompt: Prompt
  let custom: PromptSetting.Custom

  var body: some View {
    let s = preferences.language.strings.prompts
    let changed = prompt.parts.filter { prompt.builtIn($0, in: custom.from) != custom.parts[$0] ?? "" }
    if changed.isEmpty {
      Text(s.sameAsBuiltIn).foregroundStyle(Flexoki.tx2)
    }
    ForEach(changed, id: \.self) { part in
      Section {
        DiffLines(diff: PromptDiff(from: prompt.builtIn(part, in: custom.from), to: custom.parts[part] ?? ""))
          .listRowInsets(EdgeInsets())
      } header: {
        if let situation = PromptSituation(part) { Text(situation.title(in: preferences.language)) }
      }
    }
  }
}

private struct DiffLines: View {
  @Environment(Preferences.self) private var preferences
  let diff: PromptDiff
  @State private var unfolded: Set<Int> = []

  var body: some View {
    VStack(spacing: 0) {
      ForEach(Array(diff.rows.enumerated()), id: \.offset) { index, row in
        switch row {
        case .line(let line): DiffLine(line: line)
        case .fold(let lines):
          if unfolded.contains(index) {
            ForEach(Array(lines.enumerated()), id: \.offset) { DiffLine(line: $1) }
          } else {
            Button {
              unfolded.insert(index)
            } label: {
              Text(preferences.language.strings.prompts.unchangedLines(count: lines.count))
                .font(.footnote)
                .foregroundStyle(Flexoki.tx2)
                .padding(.leading, 28)
                .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
          }
        }
      }
    }
    .padding(.vertical, 6)
  }
}

private struct DiffLine: View {
  @Environment(Preferences.self) private var preferences
  let line: PromptDiff.Line

  var body: some View {
    let (sign, accent, ground, strong, kind) = look
    HStack(alignment: .firstTextBaseline, spacing: 0) {
      Text(sign).foregroundStyle(accent).frame(width: 28)
      Text(line.text.isEmpty ? " " : text(strong)).frame(maxWidth: .infinity, alignment: .leading)
    }
    .font(.footnote.monospaced())
    .padding(.trailing, 12)
    .padding(.vertical, 2)
    .background(ground)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(kind.map { "\($0): \(line.text)" } ?? line.text)
  }

  private func text(_ ground: Color) -> AttributedString {
    var changed = AttributedString(line.changed)
    changed.backgroundColor = ground
    return AttributedString(line.before) + changed + AttributedString(line.after)
  }

  private var look: (sign: String, accent: Color, ground: Color, strong: Color, kind: String?) {
    let s = preferences.language.strings.prompts
    return switch line.kind {
    case .same: ("", .clear, .clear, .clear, nil)
    case .removed: ("−", Flexoki.re, Flexoki.reBg, Flexoki.reBg2, s.removedLine)
    case .added: ("+", Flexoki.gr, Flexoki.grBg, Flexoki.grBg2, s.addedLine)
    }
  }
}
