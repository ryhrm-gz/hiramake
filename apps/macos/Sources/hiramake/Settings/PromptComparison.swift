import HiramakeCore
import SwiftUI

/// What the user's prompt has other than the built-in one, as a diff.
struct PromptComparison: View {
  @Environment(Preferences.self) private var preferences
  let prompt: Prompt
  let custom: PromptSetting.Custom
  /// Nil for the one that it was made from.
  @State private var language: AppLanguage?

  private struct Difference: Identifiable {
    let part: String
    let diff: PromptDiff
    var id: String { part }
  }

  var body: some View {
    let s = preferences.language.strings.prompts
    let builtIn = language ?? custom.from
    let differences = differences(from: builtIn)
    ScrollView {
      if differences.isEmpty {
        Text(s.sameAsBuiltIn).foregroundStyle(Flexoki.tx2).frame(maxWidth: .infinity).padding(.top, 48)
      } else {
        VStack(spacing: 0) {
          ForEach(differences) { DiffSection(title: title(of: $0.part), diff: $0.diff) }
        }
        .padding(.bottom, 4)
        .clipShape(.rect(cornerRadius: 10))
        .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Flexoki.ui2) }
        .padding(.horizontal, 20)
        .padding(.bottom, 20)
        // What is unfolded was of another text.
        .id(builtIn)
      }
    }
    .safeAreaInset(edge: .top, spacing: 0) {
      HStack(spacing: 6) {
        Text("−").foregroundStyle(Flexoki.re).accessibilityHidden(true)
        OptionPicker(
          s.compare, selection: Binding(get: { builtIn }, set: { language = $0 }), options: AppLanguage.allCases,
          placement: .init(startsWithButton: true)
        ) { s.builtIn(language: $0.name) }
        .fixedSize()
        Text("+").foregroundStyle(Flexoki.gr).accessibilityHidden(true)
        Text(s.custom).fontWeight(.medium)
        Spacer(minLength: 0)
        Text("+\(differences.reduce(0) { $0 + $1.diff.added })").foregroundStyle(Flexoki.gr)
        Text("−\(differences.reduce(0) { $0 + $1.diff.removed })").foregroundStyle(Flexoki.re)
      }
      .padding(.horizontal, 22)
      .padding(.bottom, 8)
      .background(Flexoki.bg)
    }
  }

  private func differences(from language: AppLanguage) -> [Difference] {
    prompt.parts.compactMap { part in
      let old = prompt.builtIn(part, in: language)
      let new = custom.parts[part] ?? ""
      return old == new ? nil : Difference(part: part, diff: PromptDiff(from: old, to: new))
    }
  }

  /// Nil for a prompt that is all one text.
  private func title(of part: String) -> String? {
    if prompt.sections.count == 1 { return nil }
    let language = preferences.language
    guard let situation = PromptSituation(part) else { return language.strings.prompts.alwaysSent }
    return "\(situation.section(in: language)) · \(situation.title(in: language))"
  }
}

private struct DiffSection: View {
  let title: String?
  let diff: PromptDiff
  @State private var unfolded: Set<Int> = []

  var body: some View {
    VStack(spacing: 0) {
      if let title {
        Text(title)
          .font(.subheadline.weight(.medium))
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 12)
          .padding(.vertical, 7)
          .background(Flexoki.bg2)
          .accessibilityAddTraits(.isHeader)
      }
      ForEach(Array(diff.rows.enumerated()), id: \.offset) { index, row in
        switch row {
        case .line(let line): DiffLine(line: line)
        case .fold(let lines):
          if unfolded.contains(index) {
            ForEach(Array(lines.enumerated()), id: \.offset) { DiffLine(line: $1) }
          } else {
            FoldedLines(count: lines.count) { unfolded.insert(index) }
          }
        }
      }
    }
  }
}

private struct FoldedLines: View {
  @Environment(Preferences.self) private var preferences
  let count: Int
  let onUnfold: () -> Void

  var body: some View {
    Button(action: onUnfold) {
      Text(preferences.language.strings.prompts.unchangedLines(count: count))
        .font(.subheadline)
        .foregroundStyle(Flexoki.tx2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.leading, 30)
        .padding(.vertical, 4)
        .background(Flexoki.bg2.opacity(0.5))
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
  }
}

private struct DiffLine: View {
  @Environment(Preferences.self) private var preferences
  let line: PromptDiff.Line

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 0) {
      Text(sign).foregroundStyle(accent).frame(width: 30)
      // An empty one would not be as high as the others.
      Text(line.text.isEmpty ? " " : text).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
    }
    .font(.system(size: 12, design: .monospaced))
    .lineSpacing(4)
    .padding(.trailing, 12)
    .padding(.vertical, 2)
    .background(ground)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel([kind, line.text].compactMap(\.self).joined(separator: ": "))
  }

  private var text: AttributedString {
    var changed = AttributedString(line.changed)
    changed.backgroundColor = line.kind == .added ? Flexoki.grBg2 : Flexoki.reBg2
    return AttributedString(line.before) + changed + AttributedString(line.after)
  }

  private var sign: String {
    switch line.kind {
    case .same: ""
    case .removed: "−"
    case .added: "+"
    }
  }

  private var kind: String? {
    let s = preferences.language.strings.prompts
    return switch line.kind {
    case .same: nil
    case .removed: s.removedLine
    case .added: s.addedLine
    }
  }

  private var accent: Color { line.kind == .added ? Flexoki.gr : Flexoki.re }

  private var ground: Color {
    switch line.kind {
    case .same: .clear
    case .removed: Flexoki.reBg
    case .added: Flexoki.grBg
    }
  }
}
