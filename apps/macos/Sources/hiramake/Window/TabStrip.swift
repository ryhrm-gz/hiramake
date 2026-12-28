import AppKit
import HiramakeCore
import SwiftUI

struct TabItem: Identifiable, Equatable {
  enum Icon: Equatable {
    case page(PageIcon)
    case provider(ProviderKind)
  }

  let id: String
  let title: String
  /// A model is making another title.
  var isNaming = false
  let icon: Icon
  var isRunning = false
  var approvals = 0
  var isUnread = false
  /// Where it is among those that can be dragged into another order; nil for the others, which come after them.
  var index: Int?

  fileprivate var hasMark: Bool { approvals > 0 || isRunning || isUnread }

  fileprivate var accessibilityLabel: String {
    if approvals > 0 { return "\(title)、承認待ち \(approvals)" }
    if isRunning { return "\(title)、実行中" }
    return isUnread ? "\(title)、未読" : title
  }

  /// How wide its tab is with the whole title and no more, also while it is selected.
  @MainActor fileprivate var neededWidth: CGFloat {
    let font = NSFont.systemFont(ofSize: 12, weight: .medium)
    let text = (title as NSString).size(withAttributes: [.font: font]).width.rounded(.up)
    let icons = (TabTitle.iconSize + TabTitle.spacing) * (hasMark ? 2 : 1)
    return 2 * TabButton.padding + icons + text + 1
  }
}

/// A row of tabs that share its width, down to what their titles need, from where on they scroll (`TabStripLayout`), and
/// a button at its end that opens another.
struct TabStrip<NewTab: View>: View {
  let items: [TabItem]
  let selection: String?
  let onSelect: (String) -> Void
  let onClose: (String) -> Void
  var onMove: (String, Int) -> Void = { _, _ in }
  @ViewBuilder let newTab: NewTab

  var body: some View {
    HStack(spacing: 0) {
      GeometryReader { room in
        let layout = TabStripLayout(needs: items.map(\.neededWidth), room: room.size.width)
        ScrollViewReader { scroll in
          ScrollView(.horizontal) {
            TabRow(
              items: items, selection: selection, layout: layout, onSelect: onSelect, onClose: onClose, onMove: onMove)
          }
          .scrollIndicators(.never)
          .scrollDisabled(!layout.scrolls)
          .clipShape(.capsule)
          // Also where the tabs' room changes, which would leave the selected one cut off.
          .onChange(of: [selection, "\(items.count)", "\(room.size.width)"], initial: true) {
            if let selection { scroll.scrollTo(selection) }
          }
        }
      }
      .padding([.leading, .vertical], 4)
      newTab
    }
    .frame(height: 36)
    .background(.quaternary.opacity(0.7), in: .capsule)
  }
}

/// What stands in for a `TabStrip` with a single tab: its title, by which the window can be dragged, and the buttons.
/// All are where the strip has them.
struct OnlyTab<Buttons: View>: View {
  let item: TabItem
  @ViewBuilder let buttons: Buttons

  var body: some View {
    HStack(spacing: 0) {
      TabTitle(item: item)
        .font(.system(size: 12, weight: .medium))
        .padding(.leading, 14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .contentShape(.rect)
        .gesture(WindowDragGesture())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(item.accessibilityLabel)
        .accessibilityAddTraits(.isStaticText)
        .help(item.title)
      buttons
    }
    .frame(height: 36)
  }
}

/// The look of a button at the end of a tab bar. A circle as high as a tab is under it while the pointer is on it or its
/// menu is open.
struct TabBarButtonStyle: ViewModifier {
  var isOpen = false
  @State private var isHovered = false

  func body(content: Content) -> some View {
    let isLit = isHovered || isOpen
    content
      .buttonStyle(.plain)
      .foregroundStyle(isLit ? .primary : .secondary)
      .background {
        if isLit { Circle().fill(.quaternary.opacity(0.6)).padding(4) }
      }
      .onHover { isHovered = $0 }
  }
}

/// The label of such a button. It fills the strip's height, up to its edges: only what is in the label of a plain button
/// can be pressed, not a frame around the button.
struct TabBarButtonLabel: View {
  let title: String
  let icon: PageIcon

  var body: some View {
    Label(title, icon: icon)
      .labelStyle(.iconOnly)
      .frame(width: 36, height: 36)
      .contentShape(.rect)
  }
}

private struct TabRow: View {
  /// A tab on the move, and how far it is from where it was.
  private struct Drag: Equatable {
    let id: String
    let from: Int
    var offset: CGFloat = 0
  }

  let items: [TabItem]
  let selection: String?
  let layout: TabStripLayout
  let onSelect: (String) -> Void
  let onClose: (String) -> Void
  let onMove: (String, Int) -> Void
  @State private var drag: Drag?
  @Namespace private var mark

  var body: some View {
    HStack(spacing: 0) {
      ForEach(Array(zip(items, layout.widths)), id: \.0.id) { item, width in
        let isDragged = drag?.id == item.id
        TabButton(
          item: item, isSelected: item.id == selection, width: width, mark: mark, onClose: { onClose(item.id) }
        )
        .frame(width: width, height: 28)
        .contentShape(.capsule)
        .gesture(press(item))
        .accessibilityAction { onSelect(item.id) }
        .accessibilityAction(named: "タブを閉じる") { onClose(item.id) }
        .offset(x: offset(of: item))
        .animation(isDragged ? nil : .smooth(duration: 0.22), value: target)
        .zIndex(isDragged ? 1 : 0)
      }
    }
    .animation(.smooth(duration: 0.25), value: selection)
    // The gesture of a tab that closes under the pointer never ends, and no other could be dragged.
    .onChange(of: items.map(\.id)) { _, ids in
      if let drag, !ids.contains(drag.id) { self.drag = nil }
    }
  }

  private var movable: Int { items.count { $0.index != nil } }

  /// The index the dragged tab would land at.
  private var target: Int? {
    drag.map { layout.target(from: $0.from, offset: $0.offset, movable: movable) }
  }

  private func offset(of item: TabItem) -> CGFloat {
    guard let drag, let index = item.index else { return 0 }
    return layout.offset(of: index, from: drag.from, offset: drag.offset, movable: movable)
  }

  /// As in the system's own tab bars, the press already picks the tab.
  private func press(_ item: TabItem) -> some Gesture {
    DragGesture(minimumDistance: 0, coordinateSpace: .global)
      .onChanged { value in
        if drag == nil && item.id != selection { onSelect(item.id) }
        guard let index = item.index, movable > 1 else { return }
        if drag == nil {
          guard abs(value.translation.width) > 4 else { return }
          drag = Drag(id: item.id, from: index)
        }
        drag?.offset = value.translation.width
      }
      .onEnded { _ in
        guard let drag, let target else { return }
        // The order changes just as the tabs lose their offsets, so none of them jumps.
        self.drag = nil
        if target != drag.from { onMove(drag.id, target) }
      }
  }
}

private struct TabButton: View {
  let item: TabItem
  let isSelected: Bool
  let width: CGFloat
  let mark: Namespace.ID
  let onClose: () -> Void
  @State private var isHovered = false
  @State private var titleWidth: CGFloat = 0

  static let padding: CGFloat = 10
  private let closeWidth: CGFloat = 28

  /// The title is in the middle of the tab, so a long one, or a narrow tab, begins where the close button comes.
  private var isStartUnderClose: Bool { (width - titleWidth) / 2 < closeWidth }

  var body: some View {
    TabTitle(item: item, isSelected: isSelected, isStartHidden: isHovered && isStartUnderClose)
      .font(.system(size: 12, weight: isSelected ? .medium : .regular))
      .onGeometryChange(for: CGFloat.self, of: \.size.width) { titleWidth = $0 }
      .foregroundStyle(isSelected ? .primary : .secondary)
      .padding(.horizontal, Self.padding)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background {
        if isSelected {
          Color.clear.glassEffect(.regular.interactive(), in: .capsule).matchedGeometryEffect(id: "selected", in: mark)
        } else if isHovered {
          Capsule().fill(.quaternary.opacity(0.6))
        }
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(item.accessibilityLabel)
      .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
      .overlay(alignment: .leading) {
        Button(action: onClose) {
          // Pressed also beside the circle, at the whole end of the tab, where a miss would pick the tab instead.
          Label("タブを閉じる", icon: .close, size: 12)
            .labelStyle(.iconOnly)
            .foregroundStyle(.secondary)
            .frame(width: 18, height: 18)
            .background(.quaternary, in: .circle)
            .frame(width: closeWidth, height: 28)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .opacity(isHovered ? 1 : 0)
        .help("タブを閉じる")
      }
      .onHover { isHovered = $0 }
      .help(item.title)
  }
}

/// How a tab's thread is, and the tab's icon and title.
private struct TabTitle: View {
  let item: TabItem
  var isSelected = true
  /// Hides what comes first, the mark or else the icon. That is all the close button lies over.
  var isStartHidden = false

  static let spacing: CGFloat = 6
  static let iconSize: CGFloat = 14

  var body: some View {
    HStack(spacing: Self.spacing) {
      if item.hasMark {
        // All marks take the same room, so the title stays as it is when one follows another.
        TabMark(item: item).frame(width: Self.iconSize, height: Self.iconSize).opacity(isStartHidden ? 0 : 1)
      }
      TabIcon(icon: item.icon).opacity(isStartHidden && !item.hasMark ? 0 : 1)
      NameText(
        text: item.title, isNaming: item.isNaming, color: isSelected ? .primary : .secondary, standIn: .secondary,
        lit: .primary)
    }
  }
}

/// The thread waits for an approval, runs or is unread.
private struct TabMark: View {
  let item: TabItem

  var body: some View {
    if item.approvals > 0 {
      WaitingIcon()
    } else if item.isRunning {
      LoadingIcon()
    } else if item.isUnread {
      StatusDot(color: Flexoki.ye)
    }
  }
}

private struct TabIcon: View {
  let icon: TabItem.Icon

  var body: some View {
    switch icon {
    case .page(let icon): icon.image(size: TabTitle.iconSize)
    case .provider(let provider): ProviderLogo(provider: provider, size: 13)
    }
  }
}
