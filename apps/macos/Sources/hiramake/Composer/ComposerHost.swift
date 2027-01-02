import AppKit
import HiramakeCore
import SwiftUI

/// Lies over the whole page, but is in the way only where the cards, their menus, the usage below them and an enlarged
/// image are. Files can be dropped anywhere on a composer's pane.
final class ComposerHost: NSHostingView<ComposerLayer> {
  private let composers: Composers
  /// The one whose pane files are dragged over.
  private weak var target: ComposerModel?

  init(composers: Composers) {
    self.composers = composers
    super.init(rootView: ComposerLayer(composers: composers))
    sizingOptions = []
    registerForDraggedTypes(PasteboardFiles.types)
  }

  @available(*, unavailable)
  required init(rootView: ComposerLayer) { fatalError() }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  override func hitTest(_ point: NSPoint) -> NSView? {
    let place = convert(point, from: superview)
    return composers.shown.contains { $0.covers(place) } ? super.hitTest(point) : nil
  }

  override func draggingEntered(_ sender: any NSDraggingInfo) -> NSDragOperation { draggingUpdated(sender) }

  override func draggingUpdated(_ sender: any NSDraggingInfo) -> NSDragOperation {
    let place = convert(sender.draggingLocation, from: nil)
    let over = composers.shown.first { $0.paneRect.contains(place) }
    if target !== over { target?.isDropTarget = false }
    target = over
    return over?.dragged(sender.draggingPasteboard) ?? []
  }

  override func draggingExited(_ sender: (any NSDraggingInfo)?) { target?.isDropTarget = false }

  override func draggingEnded(_ sender: any NSDraggingInfo) { target?.isDropTarget = false }

  override func prepareForDragOperation(_ sender: any NSDraggingInfo) -> Bool { true }

  override func performDragOperation(_ sender: any NSDraggingInfo) -> Bool {
    target?.drop(sender.draggingPasteboard) ?? false
  }
}

/// Puts each card where the page keeps room for it.
struct ComposerLayer: View {
  nonisolated static let space = "page"

  let composers: Composers

  var body: some View {
    GeometryReader { uncovered in
      page(toolbarHeight: uncovered.safeAreaInsets.top)
        // As the page, which goes on under the toolbar and the sidebar.
        .ignoresSafeArea()
    }
    .environment(composers.preferences)
  }

  private func page(toolbarHeight: CGFloat) -> some View {
    GeometryReader { window in
      let frame = composers.frame
      ForEach(frame.composers) { composer in
        if let place = frame.composerPlaces[composer.id] {
          ShownComposer(
            model: composers.model(of: composer.id), composer: composer, place: place, window: window.size,
            toolbarHeight: toolbarHeight)
        }
      }
    }
    .coordinateSpace(.named(Self.space))
  }
}

/// One composer: its card, the usage below it, its menu, the image that is enlarged, and what shows that files can be
/// dropped. Each is laid from the page's corner.
private struct ShownComposer: View {
  let model: ComposerModel
  let composer: WindowFrame.Composer
  let place: ComposerPlace
  let window: CGSize
  let toolbarHeight: CGFloat

  var body: some View {
    let variant = composer.state.variant
    let rect = place.frame(height: model.height, variant: variant)
    let card = CGRect(
      x: rect.minX, y: rect.minY + model.tabHeight, width: rect.width, height: rect.height - model.tabHeight)
    ComposerCard(model: model, composer: composer)
      // Another tab has a text box of its own.
      .id(composer.id)
      .frame(width: rect.width)
      .fixedSize(horizontal: false, vertical: true)
      .onGeometryChange(for: CGFloat.self) { $0.size.height.rounded(.up) } action: { model.height = $0 }
      .frame(height: rect.height, alignment: variant == .reply ? .bottom : .center)
      .opacity(place.covered ? 0 : 1)
      .accessibilityHidden(place.covered)
      .offset(x: rect.minX, y: rect.minY)
      .onChange(of: place.covered ? .zero : rect, initial: true) { model.cardRect = $1 }
      .onChange(of: place.covered ? .zero : place.pane.frame, initial: true) { model.paneRect = $1 }
      .onDisappear {
        model.cardRect = .zero
        model.paneRect = .zero
      }
    let provider = composer.state.provider
    let usage = model.usage.usage[provider]
    UsageLine(
      // `loading` changes with each read, also of another agent, so it is left alone once there is something to show.
      provider: provider, usage: usage, isLoading: usage == nil && model.usage.loading.contains(provider),
      display: model.preferences.usageDisplay, lines: composer.state.usageLines, hasBars: rect.width >= 480
    )
    .id(composer.id)
    .onGeometryChange(for: CGFloat.self) { $0.size.width.rounded(.up) } action: { model.usageWidth = $0 }
    .frame(width: rect.width, alignment: .trailing)
    .opacity(place.covered ? 0 : 1)
    .accessibilityHidden(place.covered)
    .offset(x: rect.minX, y: rect.maxY)
    if model.completion.trigger != nil && !place.covered {
      PromptMenu(model: model, card: card, window: window, toolbarHeight: toolbarHeight, opensUp: variant == .reply)
    }
    let enlarged = composer.state.draft.attachments.first { $0.key == model.enlarged }
    ZStack(alignment: .topLeading) {
      if let enlarged, let image = model.uploads.image(enlarged.key), !place.covered {
        EnlargedImage(model: model, name: enlarged.name, image: image, pane: place.pane.frame)
          .transition(.opacity)
      }
    }
    .animation(.timingCurve(0.22, 1, 0.36, 1, duration: enlarged == nil ? 0.15 : 0.25), value: enlarged?.key)
    ZStack(alignment: .topLeading) {
      if model.isDropTarget {
        DropVeil(language: model.preferences.language, pane: place.pane.frame).transition(.opacity)
      }
    }
    .animation(.easeOut(duration: 0.15), value: model.isDropTarget)
  }
}
