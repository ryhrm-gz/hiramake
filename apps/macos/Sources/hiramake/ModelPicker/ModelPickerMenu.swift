import HiramakeCore
import SwiftUI

/// The menu's rows and, beside the one that is highlighted, its choices. `ModelMenuLayout` says where each is.
struct ModelPickerMenu: View {
  let picking: ModelPicking
  let onPick: (Int) -> Void

  /// Around the cards, for their shadows.
  static let margin = 24.0

  var body: some View {
    let layout = picking.layout
    let origin = layout.area.insetBy(dx: -Self.margin, dy: -Self.margin).origin
    ZStack(alignment: .topLeading) {
      GlassCard(frame: layout.menu, origin: origin) { SectionRows(picking: picking) }
      if let section = picking.section, let index = picking.openIndex {
        GlassCard(frame: layout.items(of: index), origin: origin) {
          ItemRows(picking: picking, section: section, onPick: onPick)
            // The next row's begin at their top.
            .id(section)
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .font(.system(size: 13, weight: .medium))
    .foregroundStyle(Flexoki.tx)
    .lineLimit(1)
  }
}

private struct GlassCard<Content: View>: View {
  let frame: CGRect
  let origin: CGPoint
  @ViewBuilder let content: Content

  var body: some View {
    content
      .frame(width: frame.width, height: frame.height, alignment: .top)
      // Enough of the page's color to read it over anything: past the window's edge that may be dark in a light theme.
      .background(Flexoki.bg2.opacity(0.6), in: .rect(cornerRadius: 14))
      .glassEffect(.regular.tint(Flexoki.bg2.opacity(0.5)), in: .rect(cornerRadius: 14))
      .offset(x: frame.minX - origin.x, y: frame.minY - origin.y)
  }
}

private struct SectionRows: View {
  let picking: ModelPicking

  var body: some View {
    let sections = picking.sections
    VStack(spacing: 0) {
      ForEach(sections, id: \.self) { section in
        MenuRow(isHighlighted: section == picking.section) {
          Text(section.label)
          Spacer(minLength: 16)
          Text(picking.value(of: section)).truncationMode(.tail).foregroundStyle(Flexoki.tx2)
          TablerIcon.chevronRight.image(size: 14).foregroundStyle(Flexoki.tx2)
        }
        .accessibilityElement(children: .combine)
        // The model and the effort are of the provider.
        if section == .provider && sections.count > 1 {
          Rectangle()
            .fill(Flexoki.tx.opacity(0.15))
            .frame(height: 1)
            .padding(.horizontal, 10)
            .frame(height: ModelMenuLayout.dividerHeight)
        }
      }
    }
    .padding(.vertical, ModelMenuLayout.padding)
  }
}

private struct ItemRows: View {
  let picking: ModelPicking
  let section: ModelPicking.Section
  let onPick: (Int) -> Void

  var body: some View {
    let items = picking.items(of: section)
    ScrollViewReader { list in
      ScrollView {
        VStack(spacing: 0) {
          ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
            Button {
              onPick(index)
            } label: {
              ItemRow(item: item, isHighlighted: index == picking.item)
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(item.isPicked ? .isSelected : [])
          }
        }
        .padding(.vertical, ModelMenuLayout.padding)
      }
      .scrollBounceBehavior(.basedOnSize)
      .scrollIndicators(.never)
      .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.y } action: { picking.offset = $1 }
      .onChange(of: picking.item) { _, index in
        if let index, items.indices.contains(index) { list.scrollTo(items[index].id) }
      }
    }
  }
}

private struct ItemRow: View {
  let item: ModelPicking.Item
  let isHighlighted: Bool

  var body: some View {
    MenuRow(isHighlighted: isHighlighted) {
      if let provider = item.provider { ProviderLogo(provider: provider, size: 14) }
      Text(item.label).truncationMode(.tail)
      Spacer(minLength: 8)
      if let detail = item.detail { Text(detail).font(.system(size: 12)).foregroundStyle(Flexoki.tx2) }
      if item.isPicked { TablerIcon.check.image(size: 14) }
    }
  }
}

private struct MenuRow<Content: View>: View {
  let isHighlighted: Bool
  @ViewBuilder let content: Content

  var body: some View {
    HStack(spacing: 6) { content }
      .padding(.horizontal, 10)
      .frame(height: ModelMenuLayout.rowHeight)
      .background(isHighlighted ? Flexoki.tx.opacity(0.14) : .clear, in: .rect(cornerRadius: 8))
      .contentShape(.rect)
      .padding(.horizontal, ModelMenuLayout.padding)
  }
}
