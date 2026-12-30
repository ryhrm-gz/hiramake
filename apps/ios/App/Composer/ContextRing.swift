import HiramakeCore
import SwiftUI

/// How much of the agent's context the thread takes, as a ring that fills up. A press tells what takes it, and has the
/// conversation compacted.
struct ContextRing: View {
  @Environment(Preferences.self) private var preferences
  let context: ContextUsage
  let canCompact: Bool
  let compact: () -> Void
  @State private var isOpen = false

  var body: some View {
    Button {
      isOpen = true
    } label: {
      HStack(spacing: 5) {
        if context.showsPercent {
          Text("\(context.percent)%").font(.caption).monospacedDigit()
            .foregroundStyle(context.level.textColor ?? Flexoki.tx2)
        }
        ring
      }
      .frame(minWidth: 30, minHeight: 36)
      .contentShape(.rect)
    }
    .fixedSize()
    .popover(isPresented: $isOpen) {
      ContextDetails(context: context, canCompact: canCompact) {
        isOpen = false
        compact()
      }
      .presentationCompactAdaptation(.popover)
    }
    .accessibilityLabel(preferences.language.strings.context.label)
    .accessibilityValue("\(context.percent)%")
  }

  private var ring: some View {
    ZStack {
      Circle().stroke(Flexoki.ui3, lineWidth: 2.5)
      Circle()
        .trim(from: 0, to: context.fraction)
        .stroke(context.level.markColor, lineWidth: 2.5)
        .rotationEffect(.degrees(-90))
        .animation(.easeOut(duration: 0.3), value: context.fraction)
    }
    .frame(width: 14, height: 14)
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
  @Environment(Preferences.self) private var preferences
  let context: ContextUsage
  let canCompact: Bool
  let compact: () -> Void

  private struct Part: Identifiable {
    let label: String
    let tokens: Int
    let color: Color

    var id: String { label }
  }

  /// From the darkest to the lightest: a color would say that something is wrong.
  private var parts: [Part] {
    guard let parts = context.parts else { return [] }
    let s = preferences.language.strings.context
    return [
      Part(label: s.partTools, tokens: parts.tools, color: Flexoki.tx),
      Part(label: s.partConversation, tokens: parts.conversation, color: Flexoki.tx2),
      Part(label: s.partSystem, tokens: parts.system, color: Flexoki.tx2.opacity(0.6)),
      Part(label: s.partMemory, tokens: parts.memory, color: Flexoki.tx2.opacity(0.35)),
    ]
  }

  var body: some View {
    let language = preferences.language
    let s = language.strings.context
    VStack(alignment: .leading, spacing: 14) {
      VStack(alignment: .leading, spacing: 3) {
        HStack {
          Text(s.label)
          Spacer(minLength: 8)
          Text("\(context.percent)%").foregroundStyle(context.level.textColor ?? Flexoki.tx)
        }
        .font(.subheadline.weight(.medium))
        Text(context.limitText(in: language)).font(.caption).foregroundStyle(Flexoki.tx2)
      }
      .accessibilityElement(children: .combine)
      bar
      if !parts.isEmpty {
        VStack(spacing: 8) {
          ForEach(parts) { part in
            HStack(spacing: 8) {
              RoundedRectangle(cornerRadius: 2).fill(part.color).frame(width: 9, height: 9)
              Text(part.label).foregroundStyle(Flexoki.tx2)
              Spacer(minLength: 8)
              Text(ContextUsage.tokenText(part.tokens))
            }
            .font(.footnote)
            .accessibilityElement(children: .combine)
          }
        }
      }
      Button(action: compact) {
        Text(s.compactNow)
          .font(.footnote.weight(.medium))
          .frame(maxWidth: .infinity, minHeight: 36)
          .background(Flexoki.ui, in: .rect(cornerRadius: 10))
          .opacity(canCompact ? 1 : 0.45)
      }
      .disabled(!canCompact)
    }
    .monospacedDigit()
    .foregroundStyle(Flexoki.tx)
    .padding(20)
    .frame(width: 300, alignment: .leading)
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
}
