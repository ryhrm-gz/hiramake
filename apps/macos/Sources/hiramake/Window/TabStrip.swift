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
  /// The whole path of the file it shows, of which the title is the end.
  var path: String?
  /// A model is making another title.
  var isNaming = false
  let icon: Icon
  var isRunning = false
  var approvals = 0
  var isUnread = false
  /// The turn that is unread failed.
  var isFailed = false
  /// It has a button to close it.
  var canClose = true
  /// Where it is among those that can be dragged into another order; nil for the others, which come after them.
  var index: Int?

  fileprivate var hasMark: Bool { approvals > 0 || isRunning || isUnread }

  fileprivate func accessibilityLabel(in language: AppLanguage) -> String {
    let s = language.strings.tabs
    if approvals > 0 { return s.accessibilityApprovals(count: "\(approvals)", title: title) }
    if isRunning { return s.accessibilityRunning(title: title) }
    if !isUnread { return title }
    return isFailed ? s.accessibilityFailed(title: title) : s.accessibilityUnread(title: title)
  }

  /// How wide its tab is with the whole title and no more, also while it is selected.
  @MainActor fileprivate var neededWidth: CGFloat {
    let font = NSFont.systemFont(ofSize: 12, weight: .medium)
    let text = (title as NSString).size(withAttributes: [.font: font]).width.rounded(.up)
    let icons = (TabTitle.iconSize + TabTitle.spacing) * (hasMark ? 2 : 1)
    return 2 * TabButton.padding + icons + text + 1
  }
}

/// A tab that is dragged out of its strip, and where it would land (`PaneDrop`). The strips tell of it, and
/// `TabDragMarks` marks the place over the page.
@MainActor
@Observable
final class TabDrag {
  struct Dragged: Equatable {
    /// The pane it is of.
    let pane: String
    let item: TabItem
    /// Where the pointer is, in the page.
    var pointer: CGPoint
  }

  private let frame: WindowFrame
  private(set) var dragged: Dragged?
  private(set) var drop: PaneDrop?
  /// Where a point of the screen is in the page.
  @ObservationIgnored var pagePoint: (CGPoint) -> CGPoint? = { _ in nil }
  @ObservationIgnored var toolbarHeight = 0.0

  init(frame: WindowFrame) { self.frame = frame }

  /// The tab is outside its strip, and has moved: the pointer is at this point of the screen.
  func move(_ item: TabItem, of pane: String, to screen: CGPoint?) {
    guard let pointer = screen.flatMap(pagePoint) else { return cancel() }
    dragged = Dragged(pane: pane, item: item, pointer: pointer)
    let drop = PaneDrop(
      at: pointer, from: pane, panes: frame.panes, places: frame.panePlaces, toolbarHeight: toolbarHeight)
    if drop != self.drop { self.drop = drop }
  }

  /// It is back in its strip.
  func cancel() {
    dragged = nil
    drop = nil
  }

  /// It was let go. Gives where it lands, if anywhere.
  func end() -> PaneDrop? {
    defer { cancel() }
    return drop
  }
}

/// Where the points of a hosting view's window are on the screen, which its SwiftUI views can't tell. The tabs are in
/// two such views, and in full screen the toolbar's is in a window of its own.
@MainActor
@Observable
final class HostSpace {
  @ObservationIgnored weak var view: NSView?

  /// `point` is in SwiftUI's `.global` space: the window's, from its top.
  func screen(_ point: CGPoint) -> CGPoint? {
    guard let window = view?.window else { return nil }
    return window.convertPoint(toScreen: CGPoint(x: point.x, y: window.frame.height - point.y))
  }
}

/// A row of tabs that share its width, down to what their titles need, from where on they scroll (`TabStripLayout`), and
/// a button at its end that opens another. A tab is dragged along the row into another order, and out of it to another
/// pane or to a pane of its own.
struct TabStrip<NewTab: View>: View {
  let items: [TabItem]
  let selection: String?
  /// The pane is not the one the user is in.
  var isDimmed = false
  /// The pane the tabs are of.
  let pane: String
  let drag: TabDrag
  let onSelect: (String) -> Void
  let onClose: (String) -> Void
  let onMove: (String, Int) -> Void
  let onDrop: (String, PaneDrop) -> Void
  @ViewBuilder let newTab: NewTab

  var body: some View {
    HStack(spacing: 0) {
      GeometryReader { room in
        let layout = TabStripLayout(needs: items.map(\.neededWidth), room: room.size.width)
        ScrollViewReader { scroll in
          ScrollView(.horizontal) {
            TabRow(
              items: items, selection: selection, isDimmed: isDimmed, layout: layout, pane: pane, tabDrag: drag,
              strip: room.frame(in: .global), onSelect: onSelect, onClose: onClose, onMove: onMove, onDrop: onDrop)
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
  @Environment(Preferences.self) private var preferences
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
        .accessibilityLabel(item.accessibilityLabel(in: preferences.language))
        .accessibilityAddTraits(.isStaticText)
        .help(item.path ?? item.title)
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
    /// It has left the strip, for another pane.
    var isOut = false
  }

  let items: [TabItem]
  let selection: String?
  let isDimmed: Bool
  let layout: TabStripLayout
  let pane: String
  let tabDrag: TabDrag
  /// Where the strip is, as the gesture tells the pointer.
  let strip: CGRect
  let onSelect: (String) -> Void
  let onClose: (String) -> Void
  let onMove: (String, Int) -> Void
  let onDrop: (String, PaneDrop) -> Void
  @State private var drag: Drag?
  @Namespace private var mark
  @Environment(HostSpace.self) private var space
  @Environment(Preferences.self) private var preferences

  var body: some View {
    let closeTabLabel = preferences.language.strings.shortcuts.closeTab
    HStack(spacing: 0) {
      ForEach(Array(zip(items, layout.widths)), id: \.0.id) { item, width in
        let isDragged = drag?.id == item.id
        TabButton(
          item: item, isSelected: item.id == selection, isDimmed: isDimmed, width: width, mark: mark,
          onClose: { onClose(item.id) }
        )
        .frame(width: width, height: 28)
        .contentShape(.capsule)
        .gesture(press(item))
        .accessibilityAction { onSelect(item.id) }
        .accessibilityActions {
          if item.canClose { Button(closeTabLabel) { onClose(item.id) } }
        }
        .offset(x: offset(of: item))
        .opacity(isDragged && drag?.isOut == true ? 0.4 : 1)
        .animation(isDragged ? nil : .smooth(duration: 0.22), value: target)
        .zIndex(isDragged ? 1 : 0)
      }
    }
    .animation(.smooth(duration: 0.25), value: selection)
    // The gesture of a tab that closes under the pointer never ends, and no other could be dragged.
    .onChange(of: items.map(\.id)) { _, ids in
      guard let drag, !ids.contains(drag.id) else { return }
      if drag.isOut { tabDrag.cancel() }
      self.drag = nil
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
        guard let index = item.index else { return }
        if drag == nil {
          guard max(abs(value.translation.width), abs(value.translation.height)) > 4 else { return }
          drag = Drag(id: item.id, from: index)
        }
        // With some room around the strip, so that a hand that wavers does not take the tab out.
        let isOut = !strip.insetBy(dx: -8, dy: -12).contains(value.location)
        if isOut {
          tabDrag.move(item, of: pane, to: space.screen(value.location))
        } else if drag?.isOut == true {
          tabDrag.cancel()
        }
        drag?.isOut = isOut
        // Outside, it stays where it was.
        drag?.offset = isOut ? 0 : value.translation.width
      }
      .onEnded { _ in
        guard let drag, let target else { return }
        // The order changes just as the tabs lose their offsets, so none of them jumps.
        self.drag = nil
        if drag.isOut {
          if let drop = tabDrag.end() { onDrop(drag.id, drop) }
        } else if target != drag.from {
          onMove(drag.id, target)
        }
      }
  }
}

/// A tab on its way to another pane, as it follows the pointer.
struct TabGhost: View {
  let item: TabItem

  var body: some View {
    TabTitle(item: item)
      .font(.system(size: 12, weight: .medium))
      .lineLimit(1)
      .padding(.horizontal, TabButton.padding)
      .frame(height: 28)
      .frame(maxWidth: 200)
      .fixedSize()
      .background(Flexoki.bg2, in: .capsule)
      .overlay { Capsule().strokeBorder(Flexoki.ui2) }
      .shadow(color: .black.opacity(0.2), radius: 8, y: 4)
      .accessibilityHidden(true)
  }
}

private struct TabButton: View {
  @Environment(Preferences.self) private var preferences
  let item: TabItem
  let isSelected: Bool
  let isDimmed: Bool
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
    let language = preferences.language
    let closeTabLabel = language.strings.shortcuts.closeTab
    // The shown tab of a pane the user is not in is no brighter than the others.
    TabTitle(item: item, isSelected: isSelected && !isDimmed, isStartHidden: isHovered && item.canClose && isStartUnderClose)
      .font(.system(size: 12, weight: isSelected ? .medium : .regular))
      .onGeometryChange(for: CGFloat.self, of: \.size.width) { titleWidth = $0 }
      .foregroundStyle(isSelected && !isDimmed ? .primary : .secondary)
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
      .accessibilityLabel(item.accessibilityLabel(in: language))
      .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
      .overlay(alignment: .leading) {
        if item.canClose {
          Button(action: onClose) {
            // Pressed also beside the circle, at the whole end of the tab, where a miss would pick the tab instead.
            Label(closeTabLabel, icon: .close, size: 12)
              .labelStyle(.iconOnly)
              .foregroundStyle(.secondary)
              .frame(width: 18, height: 18)
              .background(.quaternary, in: .circle)
              .frame(width: closeWidth, height: 28)
              .contentShape(.rect)
          }
          .buttonStyle(.plain)
          .opacity(isHovered ? 1 : 0)
          .help(closeTabLabel)
        }
      }
      .onHover { isHovered = $0 }
      .help(item.path ?? item.title)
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

/// The thread waits for an approval, runs, has failed or is unread.
private struct TabMark: View {
  let item: TabItem

  var body: some View {
    if item.approvals > 0 {
      WaitingIcon()
    } else if item.isRunning {
      LoadingIcon()
    } else if item.isUnread {
      StatusDot(color: item.isFailed ? Flexoki.re : Flexoki.ye)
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
