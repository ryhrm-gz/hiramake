import HiramakeCore
import SwiftUI

/// How much of the agent's context the thread takes, as a ring that fills up. The number is beside it only once there is
/// little left. A press tells what takes it, and has the conversation compacted.
struct ContextRing: View {
  @Environment(Preferences.self) private var preferences
  let context: ContextUsage
  let canCompact: Bool
  let compact: () -> Void
  @State private var isHovered = false
  @State private var isOpen = false
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    let language = preferences.language
    let s = language.strings.context
    Button {
      isOpen.toggle()
    } label: {
      HStack(spacing: 5) {
        if context.showsPercent {
          Text("\(context.percent)%")
            .font(.system(size: 11))
            .monospacedDigit()
            .foregroundStyle(context.level.textColor ?? Flexoki.tx2)
        }
        ring
      }
      .padding(.horizontal, 7)
      .frame(height: 28)
      .background(isHovered || isOpen ? Flexoki.ui : .clear, in: .rect(cornerRadius: 8))
      .contentShape(.rect)
      .animation(.easeOut(duration: isHovered ? 0.12 : 0.2), value: isHovered)
    }
    .buttonStyle(.plain)
    .fixedSize()
    .onHover { isHovered = $0 }
    .help(s.percent(percent: "\(context.percent)"))
    .instantPopover(isPresented: $isOpen, edge: .minY) {
      ContextDetails(context: context, canCompact: canCompact, language: language) {
        isOpen = false
        compact()
      }
    }
    .accessibilityLabel(s.label)
    .accessibilityValue("\(context.percent)%")
  }

  private var ring: some View {
    ZStack {
      Circle().stroke(Flexoki.ui3, lineWidth: 2.5)
      Circle()
        .trim(from: 0, to: context.fraction)
        .stroke(context.level.markColor, lineWidth: 2.5)
        .rotationEffect(.degrees(-90))
        .animation(reduceMotion ? nil : .easeOut(duration: 0.3), value: context.fraction)
    }
    .frame(width: 12, height: 12)
    // The stroke goes over the circle's edge.
    .padding(2)
  }
}

extension ContextUsage.Level {
  fileprivate var textColor: Color? {
    switch self {
    case .normal: nil
    case .high: Flexoki.orTx
    case .critical: Flexoki.reTx
    }
  }

  fileprivate var markColor: Color {
    switch self {
    case .normal: Flexoki.tx2
    case .high: Flexoki.or
    case .critical: Flexoki.re
    }
  }
}

/// What takes the context, as far as the agent tells, and a button to compact the conversation.
private struct ContextDetails: View {
  let context: ContextUsage
  let canCompact: Bool
  let language: AppLanguage
  let compact: () -> Void

  private struct Part: Identifiable {
    let label: String
    let tokens: Int
    let color: Color

    var id: String { label }
  }

  /// From the darkest to the lightest: a color would say that something is wrong.
  private var parts: [Part] {
    guard let parts = context.parts else {
      return []
    }
    let s = language.strings.context
    return [
      Part(label: s.partTools, tokens: parts.tools, color: Flexoki.tx),
      Part(label: s.partConversation, tokens: parts.conversation, color: Flexoki.tx2),
      Part(label: s.partSystem, tokens: parts.system, color: Flexoki.tx2.opacity(0.6)),
      Part(label: s.partMemory, tokens: parts.memory, color: Flexoki.tx2.opacity(0.35)),
    ]
  }

  var body: some View {
    let s = language.strings.context
    VStack(alignment: .leading, spacing: 12) {
      VStack(alignment: .leading, spacing: 2) {
        HStack {
          Text(s.label)
          Spacer(minLength: 0)
          Text("\(context.percent)%").monospacedDigit().foregroundStyle(context.level.textColor ?? Flexoki.tx)
        }
        .font(.system(size: 13, weight: .medium))
        Text(context.limitText(in: language)).font(.system(size: 11)).monospacedDigit().foregroundStyle(Flexoki.tx2)
      }
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isHeader)
      bar
      if !parts.isEmpty {
        VStack(spacing: 6) { ForEach(parts) { row($0) } }
      }
      CompactButton(language: language, action: compact).disabled(!canCompact)
    }
    .foregroundStyle(Flexoki.tx)
    .padding(16)
    .frame(width: 280, alignment: .leading)
    .popoverGround()
  }

  private var bar: some View {
    GeometryReader { bar in
      let perToken = bar.size.width / Double(max(context.maxTokens, context.usedTokens, 1))
      HStack(spacing: 0) {
        if parts.isEmpty {
          context.level.markColor.frame(width: Double(context.usedTokens) * perToken)
        } else {
          ForEach(parts) { part in part.color.frame(width: Double(part.tokens) * perToken) }
        }
      }
    }
    .frame(height: 6)
    .background(Flexoki.ui3.opacity(0.6))
    .clipShape(.capsule)
    .accessibilityHidden(true)
  }

  private func row(_ part: Part) -> some View {
    HStack(spacing: 7) {
      RoundedRectangle(cornerRadius: 2).fill(part.color).frame(width: 8, height: 8)
      Text(part.label).foregroundStyle(Flexoki.tx2)
      Spacer(minLength: 0)
      Text(ContextUsage.tokenText(part.tokens)).monospacedDigit()
    }
    .font(.system(size: 12))
    .accessibilityElement(children: .combine)
  }
}

private struct CompactButton: View {
  let language: AppLanguage
  let action: () -> Void
  @Environment(\.isEnabled) private var isEnabled
  @State private var isHovered = false

  var body: some View {
    let s = language.strings.context
    Button(action: action) {
      Text(s.compactNow)
        .font(.system(size: 12))
        .padding(.horizontal, 10)
        .frame(height: 26)
        .background(isHovered && isEnabled ? Flexoki.ui2 : Flexoki.ui, in: .rect(cornerRadius: 8))
        .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Flexoki.ui2) }
        .contentShape(.rect)
        .opacity(isEnabled ? 1 : 0.45)
    }
    .buttonStyle(.plain)
    .onHover { isHovered = $0 }
    .help(isEnabled ? s.compactHint : s.compactDisabledHint)
  }
}
