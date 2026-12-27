import AppKit
import HiramakeCore
import SwiftUI

/// Lies over the whole page, but is in the way only where the card, its menu, the usage below it and an enlarged image
/// are.
final class ComposerHost: NSHostingView<ComposerLayer> {
  private let model: ComposerModel

  init(model: ComposerModel) {
    self.model = model
    super.init(rootView: ComposerLayer(model: model))
    sizingOptions = []
    registerForDraggedTypes(PasteboardFiles.types)
  }

  @available(*, unavailable)
  required init(rootView: ComposerLayer) { fatalError() }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  override func hitTest(_ point: NSPoint) -> NSView? {
    let place = convert(point, from: superview)
    let isOurs = [model.cardRect, model.menuRect, model.usageRect, model.enlargedRect].contains { $0.contains(place) }
    return isOurs ? super.hitTest(point) : nil
  }

  override func draggingEntered(_ sender: any NSDraggingInfo) -> NSDragOperation { draggingUpdated(sender) }

  override func draggingUpdated(_ sender: any NSDraggingInfo) -> NSDragOperation {
    let isOver = model.cardRect.contains(convert(sender.draggingLocation, from: nil))
    return model.dragged(isOver ? sender.draggingPasteboard : nil)
  }

  override func draggingExited(_ sender: (any NSDraggingInfo)?) { model.isDropTarget = false }

  override func draggingEnded(_ sender: any NSDraggingInfo) { model.isDropTarget = false }

  override func prepareForDragOperation(_ sender: any NSDraggingInfo) -> Bool { true }

  override func performDragOperation(_ sender: any NSDraggingInfo) -> Bool { model.drop(sender.draggingPasteboard) }
}

/// Puts the card where the page keeps room for it.
struct ComposerLayer: View {
  nonisolated static let space = "page"

  let model: ComposerModel

  var body: some View {
    GeometryReader { uncovered in
      page(toolbarHeight: uncovered.safeAreaInsets.top)
        // As the page, which goes on under the toolbar and the sidebar.
        .ignoresSafeArea()
    }
  }

  private func page(toolbarHeight: CGFloat) -> some View {
    GeometryReader { window in
      if let composer = model.frame.composer, let place = model.frame.composerPlaces[composer.id] {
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
          .onDisappear { model.cardRect = .zero }
        let provider = composer.state.provider
        UsageLine(
          provider: provider, usage: model.usage.usage[provider], display: model.preferences.usageDisplay,
          hasBars: rect.width >= 480
        )
        .id(composer.id)
        .onGeometryChange(for: CGFloat.self) { $0.size.width.rounded(.up) } action: { model.usageWidth = $0 }
        .frame(width: rect.width, alignment: .trailing)
        .opacity(place.covered ? 0 : 1)
        .accessibilityHidden(place.covered)
        .offset(x: rect.minX, y: rect.maxY)
        if model.completion.trigger != nil && !place.covered {
          PromptMenu(
            model: model, card: card, window: window.size, toolbarHeight: toolbarHeight, opensUp: variant == .reply)
        }
        let enlarged = composer.state.draft.attachments.first { $0.key == model.enlarged }
        ZStack(alignment: .topLeading) {
          if let enlarged, let image = model.uploads.image(enlarged.key), !place.covered {
            EnlargedImage(model: model, name: enlarged.name, image: image, pane: place.pane.frame)
              .transition(.opacity)
          }
        }
        .animation(.timingCurve(0.22, 1, 0.36, 1, duration: enlarged == nil ? 0.15 : 0.25), value: enlarged?.key)
      }
    }
    .coordinateSpace(.named(Self.space))
  }
}
