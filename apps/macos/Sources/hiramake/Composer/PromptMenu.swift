import AppKit
import HiramakeCore
import SwiftUI

/// The choices for what is being typed, lined up with the card, and the highlighted one in full beside its row. The
/// keyboard stays with the text box.
struct PromptMenu: View {
  let model: ComposerModel
  let card: CGRect
  let window: CGSize
  /// What of the window's top the menu stays clear of.
  let toolbarHeight: CGFloat
  /// Above the card rather than below it.
  let opensUp: Bool

  private static let gap = 8.0

  var body: some View {
    let room = max((opensUp ? card.minY - toolbarHeight : window.height - card.maxY) - 2 * Self.gap, 0)
    let beside = window.width - card.maxX - 2 * Self.gap
    Group {
      if let notice = model.completion.notice {
        MenuNotice(text: notice)
      } else {
        SuggestionList(model: model, maxHeight: min(330, room))
      }
    }
    .modifier(Popup())
    .frame(width: card.width)
    .overlayPreferenceValue(HighlightedRow.self) { row in
      // With too little room to read it, there is none.
      if let picked = model.completion.picked, let row, beside >= 200 {
        GeometryReader { menu in
          let bounds = menu[row]
          if bounds.midY > 0 && bounds.midY < menu.size.height {
            SuggestionDetail(suggestion: picked)
              .modifier(Popup())
              .frame(width: min(280, beside))
              .fixedSize(horizontal: false, vertical: true)
              // It goes on past the menu's end, away from the card.
              .frame(height: opensUp ? bounds.maxY : 0, alignment: opensUp ? .bottom : .top)
              .offset(x: menu.size.width + Self.gap, y: opensUp ? 0 : bounds.minY)
          }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
      }
    }
    .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(ComposerLayer.space)) } action: { model.menuRect = $0 }
    .onDisappear { model.menuRect = .zero }
    .frame(height: opensUp ? max(card.minY - Self.gap, 0) : nil, alignment: .bottom)
    .offset(x: card.minX, y: opensUp ? 0 : card.maxY + Self.gap)
    .font(.system(size: 13))
    .foregroundStyle(Flexoki.tx)
  }
}

private struct Popup: ViewModifier {
  func body(content: Content) -> some View {
    content
      .frame(maxWidth: .infinity, alignment: .leading)
      .clipShape(.rect(cornerRadius: 12))
      .background {
        RoundedRectangle(cornerRadius: 12)
          .fill(Flexoki.bg2)
          .strokeBorder(Flexoki.ui2)
          .shadow(color: .black.opacity(0.24), radius: 12, y: 8)
      }
  }
}

/// Why there is nothing to pick.
private struct MenuNotice: View {
  let text: String

  var body: some View {
    Text(text)
      .foregroundStyle(Flexoki.tx2)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.horizontal, 12)
      .padding(.vertical, 10)
  }
}

private struct HighlightedRow: PreferenceKey {
  static let defaultValue: Anchor<CGRect>? = nil
  static func reduce(value: inout Anchor<CGRect>?, nextValue: () -> Anchor<CGRect>?) { value = value ?? nextValue() }
}

private struct SuggestionList: View {
  let model: ComposerModel
  let maxHeight: CGFloat
  /// Where the pointer was when it last picked a row. A list that scrolls under a resting one keeps the keys' row.
  @State private var pointer = NSEvent.mouseLocation

  private static let rowHeight = 32.0

  var body: some View {
    let completion = model.completion
    let headings = SuggestionHeading.all(in: completion.suggestions)
    ScrollViewReader { list in
      ScrollView {
        VStack(spacing: 0) {
          ForEach(Array(completion.suggestions.enumerated()), id: \.element) { index, suggestion in
            let isHighlighted = index == completion.highlighted
            if let heading = headings[index] { SuggestionHeading(text: heading) }
            SuggestionRow(suggestion: suggestion, isHighlighted: isHighlighted)
              .frame(height: Self.rowHeight)
              .anchorPreference(key: HighlightedRow.self, value: .bounds) { isHighlighted ? $0 : nil }
              .onContinuousHover { phase in
                guard case .active = phase, NSEvent.mouseLocation != pointer else { return }
                pointer = NSEvent.mouseLocation
                completion.highlight(index)
              }
              .onTapGesture { model.textView?.pick(suggestion) }
          }
        }
        .padding(4)
      }
      .scrollBounceBehavior(.basedOnSize)
      .frame(
        height: min(
          CGFloat(completion.suggestions.count) * Self.rowHeight + CGFloat(headings.count) * SuggestionHeading.height
            + 8, maxHeight)
      )
      .onChange(of: completion.picked) { _, picked in
        if let picked { list.scrollTo(picked) }
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel(
      completion.trigger?.kind == .skill
        ? "スキル" : headings.isEmpty ? "ファイルとフォルダ" : "スレッド、モデル、ファイル、フォルダ")
  }
}

/// What the rows below it are, where the menu has threads or models beside the files.
private struct SuggestionHeading: View {
  static let height = 26.0

  let text: String

  var body: some View {
    Text(text)
      .font(.system(size: 11, weight: .medium))
      .foregroundStyle(Flexoki.tx2)
      .padding(.horizontal, 8)
      .frame(maxWidth: .infinity, alignment: .leading)
      .frame(height: Self.height)
      .accessibilityAddTraits(.isHeader)
  }

  /// By the index of the row that each is above. None if all are files, or skills.
  static func all(in suggestions: [PromptSuggestion]) -> [Int: String] {
    let groups = suggestions.map { suggestion in
      switch suggestion {
      case .thread: "スレッド"
      case .model: "モデル"
      case .file, .skill: "ファイルとフォルダ"
      }
    }
    var headings: [Int: String] = [:]
    for (index, group) in groups.enumerated() where index == 0 || groups[index - 1] != group { headings[index] = group }
    return headings.values.allSatisfy { $0 == "ファイルとフォルダ" } ? [:] : headings
  }
}

/// A suggestion's icon and name, and what tells it from others with that name.
private struct SuggestionRow: View {
  let suggestion: PromptSuggestion
  let isHighlighted: Bool

  var body: some View {
    HStack(spacing: 8) {
      switch suggestion {
      case .model(let provider, _): ProviderLogo(provider: provider, size: 14)
      case .thread(let thread): ProviderLogo(provider: thread.provider, size: 14)
      case .file, .skill: icon.image(size: 14).foregroundStyle(Flexoki.tx2)
      }
      Text(suggestion.mention.name).truncationMode(.tail).layoutPriority(1)
      Text(description).truncationMode(.tail).foregroundStyle(Flexoki.tx2)
      Spacer(minLength: 0)
      if case .thread(let thread) = suggestion { ThreadActivity(thread: thread).layoutPriority(2) }
    }
    .lineLimit(1)
    .padding(.horizontal, 8)
    .frame(maxHeight: .infinity)
    .background(isHighlighted ? Flexoki.ui : .clear, in: .rect(cornerRadius: 8))
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(isHighlighted ? [.isButton, .isSelected] : .isButton)
  }

  private var icon: PageIcon {
    switch suggestion {
    case .file(let entry): entry.kind == .directory ? .folder : .file
    case .skill(let skill): skill.builtin ? .cube : .bolt
    // They have their provider's logo.
    case .thread, .model: .cube
    }
  }

  private var description: String {
    switch suggestion {
    case .thread(let thread): thread.place
    case .model(let provider, _): provider.label
    case .file(let entry): entry.path.split(separator: "/").dropLast().joined(separator: "/")
    // One line of it.
    case .skill(let skill): skill.description.replacing(/\s+/, with: " ")
    }
  }
}

private struct SuggestionDetail: View {
  let suggestion: PromptSuggestion

  var body: some View {
    Group {
      switch suggestion {
      case .thread(let thread): ThreadDetail(thread: thread)
      case .model(let provider, let model): ModelDetail(provider: provider, model: model)
      case .file(let entry): PathTree(entry: entry)
      case .skill(let skill): SkillDetail(skill: skill)
      }
    }
    .padding(12)
  }
}

/// Whether a thread is at work, or when it last was, as in the page's lists of threads.
private struct ThreadActivity: View {
  let thread: FoundThread

  var body: some View {
    if let activity = thread.activity(at: .now) {
      HStack(spacing: 6) {
        if thread.running { LoadingIcon().accessibilityHidden(true) }
        Text(activity)
      }
      .font(.system(size: 12))
      .monospacedDigit()
      .foregroundStyle(Flexoki.tx2)
    }
  }
}

/// A thread's title, where it runs, and the start of the last thing its agent said.
private struct ThreadDetail: View {
  let thread: FoundThread

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(thread.title).fontWeight(.medium).lineLimit(3)
      HStack(spacing: 6) {
        ProviderLogo(provider: thread.provider, size: 14)
        Text(thread.place).truncationMode(.middle)
        Spacer(minLength: 0)
        ThreadActivity(thread: thread).layoutPriority(1)
      }
      .lineLimit(1)
      .font(.system(size: 12))
      .foregroundStyle(Flexoki.tx2)
      if let reply = thread.lastReply {
        Text(PromptText.shorten(MarkdownText.plain(reply.text))).lineSpacing(3).lineLimit(8).foregroundStyle(Flexoki.tx2)
      }
    }
  }
}

/// A model's name, whose it is, and what naming it does.
private struct ModelDetail: View {
  let provider: ProviderKind
  let model: ModelMenu.Model

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(model.label).fontWeight(.medium)
      HStack(spacing: 6) {
        ProviderLogo(provider: provider, size: 14)
        Text(provider.label)
      }
      .font(.system(size: 12))
      .foregroundStyle(Flexoki.tx2)
      Text("依頼した部分の作業をこのモデルにまかせます。終わると、元のエージェントが結果を受け取って続けます。")
        .lineSpacing(3)
        .foregroundStyle(Flexoki.tx2)
    }
  }
}

/// A skill's name, where it comes from when it is the agent's own, and its description.
private struct SkillDetail: View {
  let skill: ProviderSkill

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(skill.name).fontWeight(.medium)
      if skill.builtin {
        HStack(spacing: 6) {
          PageIcon.cube.image(size: 14)
          Text("組み込み")
        }
        .font(.system(size: 12))
        .foregroundStyle(Flexoki.tx2)
      }
      if !skill.description.isEmpty {
        Text(skill.description).lineSpacing(3).lineLimit(8).foregroundStyle(Flexoki.tx2)
      }
    }
  }
}

/// The folders down to a file or folder, one level per line, with a rule for each level above.
private struct PathTree: View {
  let entry: FileEntry

  var body: some View {
    let levels = entry.levels
    VStack(alignment: .leading, spacing: 0) {
      ForEach(Array(levels.enumerated()), id: \.offset) { depth, label in
        let isLast = depth == levels.count - 1
        HStack(spacing: 0) {
          ForEach(0..<depth, id: \.self) { _ in
            Rectangle().fill(Flexoki.ui2).frame(width: 1).padding(.leading, 7).padding(.trailing, 11)
          }
          (isLast && entry.kind == .file ? PageIcon.file : .folder).image(size: 14)
            .foregroundStyle(Flexoki.tx2)
            .padding(.trailing, 6)
          Text(label).lineLimit(1).truncationMode(.tail).foregroundStyle(isLast ? Flexoki.tx : Flexoki.tx2)
        }
        .frame(height: 26)
      }
    }
  }
}
