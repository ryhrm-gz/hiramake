import AppKit
import SwiftUI

/// An image of the message over the thread's pane, at its own size or as large as the pane lets it be, until a click or
/// Escape. The page shows one in the timeline the same way (`AttachedImage.ts`): change both together.
struct EnlargedImage: View {
  let model: ComposerModel
  let name: String
  let image: CGImage
  let pane: CGRect
  @State private var keys: Any?

  private static let margin = 24.0

  var body: some View {
    let size = CGSize(width: image.width, height: image.height)
    let scale = min(
      1, max(pane.width - 2 * Self.margin, 0) / size.width, max(pane.height - 2 * Self.margin, 0) / size.height)
    Button(action: close) {
      Image(decorative: image, scale: 1)
        .resizable()
        .frame(width: size.width * scale, height: size.height * scale)
        .clipShape(.rect(cornerRadius: 12))
        .shadow(color: .black.opacity(0.28), radius: 16, y: 12)
        .frame(width: pane.width, height: pane.height)
        .background(Flexoki.bg)
        .contentShape(.rect)
    }
    .buttonStyle(EnlargedImageStyle())
    .pointerStyle(.zoomOut)
    .accessibilityLabel(model.preferences.language.strings.composer.closeEnlargedImage(name: name))
    .accessibilityAddTraits(.isModal)
    .offset(x: pane.minX, y: pane.minY)
    .onChange(of: pane, initial: true) { model.enlargedRect = $1 }
    .onAppear(perform: takeKeys)
    .onDisappear {
      if let keys { NSEvent.removeMonitor(keys) }
      model.enlargedRect = .zero
      model.enlarged = nil
    }
  }

  private func close() { model.enlarged = nil }

  /// The text box below it keeps the keyboard, but gets nothing that is typed. Shortcuts go on to the window.
  private func takeKeys() {
    keys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak model] event in
      guard let model, model.enlarged != nil, event.window === model.textView?.window,
        event.modifierFlags.isDisjoint(with: [.command, .control])
      else { return event }
      if MenuKey(event) == .close { model.enlarged = nil }
      return nil
    }
  }
}

/// Does not dim under a press.
private struct EnlargedImageStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View { configuration.label }
}
