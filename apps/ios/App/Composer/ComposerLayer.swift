import HiramakeCore
import SwiftUI

/// Lies over the page, and has each composer where the page keeps room for it.
struct ComposerLayer: View {
  let composers: Composers

  var body: some View {
    GeometryReader { page in
      let frame = composers.frame
      ForEach(frame.composers) { composer in
        if let place = frame.composerPlaces[composer.id] {
          ShownComposer(
            model: composers.model(of: composer.id), composer: composer, place: place, page: page.size)
        }
      }
    }
  }
}

/// One composer: its card, the usage below it and its menu. Each is laid from the page's corner.
private struct ShownComposer: View {
  let model: ComposerModel
  let composer: WindowFrame.Composer
  let place: ComposerPlace
  let page: CGSize

  private static let gap = 8.0

  var body: some View {
    let rect = rect
    ComposerCard(model: model, composer: composer)
      // Another tab has a text box of its own.
      .id(composer.id)
      .frame(width: rect.width)
      .fixedSize(horizontal: false, vertical: true)
      .onGeometryChange(for: CGFloat.self) { $0.size.height.rounded(.up) } action: { model.height = $0 }
      .frame(height: rect.height, alignment: isReply ? .bottom : .center)
      .offset(x: rect.minX, y: rect.minY)
      .opacity(place.covered ? 0 : 1)
      .allowsHitTesting(!place.covered)
      .accessibilityHidden(place.covered)
    let provider = composer.state.provider
    UsageLine(provider: provider, usage: model.usage.usage[provider], lines: composer.state.usageLines)
      .onGeometryChange(for: CGFloat.self) { $0.size.width.rounded(.up) } action: { model.usageWidth = $0 }
      .frame(width: rect.width, alignment: .trailing)
      .offset(x: rect.minX, y: rect.maxY)
      .opacity(place.covered ? 0 : 1)
      .allowsHitTesting(!place.covered)
      .accessibilityHidden(place.covered)
    if model.completion.trigger != nil && !place.covered {
      let above = rect.minY - 2 * Self.gap
      let below = page.height - rect.maxY - 2 * Self.gap
      let opensUp = isReply || above > below
      let room = max(opensUp ? above : below, 0)
      PromptMenu(model: model, maxHeight: min(300, room))
        .frame(width: rect.width)
        .frame(height: room, alignment: opensUp ? .bottom : .top)
        .offset(x: rect.minX, y: opensUp ? Self.gap : rect.maxY + Self.gap)
    }
  }

  private var isReply: Bool { composer.state.variant == .reply }

  /// A reply stays at the page's end, which moves with the keyboard at once, while the page still has to be laid out.
  private var rect: CGRect {
    guard isReply else { return place.frame(height: model.height, variant: .start) }
    let below = place.pane.y + place.pane.height - (place.y + place.height)
    return CGRect(x: place.x, y: page.height - below - model.height, width: place.width, height: model.height)
  }
}
