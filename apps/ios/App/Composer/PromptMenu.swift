import HiramakeCore
import SwiftUI

/// The choices for what is being typed after `@` or `/`, at the card's edge.
struct PromptMenu: View {
  let model: ComposerModel
  let maxHeight: CGFloat
  @State private var contentHeight = 0.0

  var body: some View {
    Group {
      if let notice = model.completion.notice {
        Text(notice)
          .font(.subheadline)
          .foregroundStyle(Flexoki.tx2)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(16)
      } else {
        ScrollView {
          rows.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(height: min(contentHeight, maxHeight))
      }
    }
    .background(Flexoki.bg2, in: .rect(cornerRadius: 16))
    .clipShape(.rect(cornerRadius: 16))
    .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(Flexoki.ui2) }
    .shadow(color: .black.opacity(0.15), radius: 12, y: 4)
  }

  private var rows: some View {
    let language = model.preferences.language
    let suggestions = model.completion.suggestions
    let headings = Self.headings(of: suggestions, in: language)
    return LazyVStack(spacing: 0) {
      ForEach(Array(suggestions.enumerated()), id: \.element) { index, suggestion in
        if let heading = headings[index] {
          Text(heading)
            .font(.caption.weight(.medium))
            .foregroundStyle(Flexoki.tx2)
            .padding(.horizontal, 16)
            .padding(.top, 10)
            .padding(.bottom, 2)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityAddTraits(.isHeader)
        }
        Button {
          model.textView?.pick(suggestion)
        } label: {
          SuggestionRow(suggestion: suggestion, language: language)
        }
        .buttonStyle(RowButtonStyle())
      }
    }
    .padding(.vertical, 6)
  }

  /// By the index of the row that each is above. None if all are files, or skills.
  private static func headings(of suggestions: [PromptSuggestion], in language: AppLanguage) -> [Int: String] {
    let s = language.strings.composer
    let groups = suggestions.map { suggestion in
      switch suggestion {
      case .thread: s.menuThreads
      case .terminal: s.menuTerminals
      case .model: s.menuModels
      case .file, .skill: s.menuFilesAndFolders
      }
    }
    var headings: [Int: String] = [:]
    for (index, group) in groups.enumerated() where index == 0 || groups[index - 1] != group { headings[index] = group }
    return headings.values.allSatisfy { $0 == s.menuFilesAndFolders } ? [:] : headings
  }
}

/// A suggestion's icon and name, and what tells it from others with that name.
private struct SuggestionRow: View {
  let suggestion: PromptSuggestion
  let language: AppLanguage

  var body: some View {
    HStack(spacing: 10) {
      switch suggestion {
      case .model(let provider, _): ProviderLogo(provider: provider, size: 16)
      case .thread(let thread): ProviderLogo(provider: thread.provider, size: 16)
      case .file(let entry): icon(entry.kind == .directory ? .folder : .file)
      case .skill(let skill): icon(skill.builtin ? .cube : .bolt)
      case .terminal: icon(.terminal)
      }
      VStack(alignment: .leading, spacing: 1) {
        Text(suggestion.mention.name(in: language)).font(.subheadline).lineLimit(1)
        if !description.isEmpty {
          Text(description).font(.caption).foregroundStyle(Flexoki.tx2).lineLimit(1).truncationMode(.middle)
        }
      }
      Spacer(minLength: 0)
      switch suggestion {
      case .thread(let thread):
        if thread.running {
          running
        } else if let activity = thread.activity(at: .now, in: language) {
          Text(activity).font(.caption).foregroundStyle(Flexoki.tx2)
        }
      case .terminal(let terminal) where terminal.run == .running: running
      case .terminal, .model, .file, .skill: EmptyView()
      }
    }
    .padding(.horizontal, 16)
    .frame(minHeight: 44)
    .accessibilityElement(children: .combine)
  }

  private var running: some View { LoadingIcon().accessibilityLabel(language.strings.common.running) }

  private func icon(_ icon: PageIcon) -> some View { icon.image(size: 16).foregroundStyle(Flexoki.tx2) }

  private var description: String {
    switch suggestion {
    case .thread(let thread): thread.place
    case .terminal: ""
    case .model(let provider, _): provider.label
    case .file(let entry): entry.path.split(separator: "/").dropLast().joined(separator: "/")
    // One line of it.
    case .skill(let skill): skill.description.replacing(/\s+/, with: " ")
    }
  }
}
