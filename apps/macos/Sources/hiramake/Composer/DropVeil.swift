import HiramakeCore
import SwiftUI

/// Covers a thread's pane while files are dragged over it: they can be dropped anywhere on it.
struct DropVeil: View {
  let language: AppLanguage
  let pane: CGRect

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 12)
    VStack(spacing: 8) {
      PageIcon.photo.image(size: 28)
      Text(language.strings.composer.dropToAttach).font(.system(size: 14, weight: .semibold))
    }
    .foregroundStyle(Flexoki.cyTx)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(Flexoki.cyBg.opacity(0.6), in: shape)
    .overlay { shape.strokeBorder(Flexoki.cy, style: StrokeStyle(lineWidth: 1.5, dash: [5, 4])) }
    .padding(10)
    .frame(width: pane.width, height: pane.height)
    .background(Flexoki.bg.opacity(0.9))
    .offset(x: pane.minX, y: pane.minY)
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}
