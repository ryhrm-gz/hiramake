import AppKit

/// The window that the system moves the toolbar to in full screen, over the main one. It has a gray ground there, which
/// this takes away, so that the page is behind the toolbar as it else is.
@MainActor
final class FullScreenBar: NSObject {
  private let bar: NSWindow
  private let main: NSWindow

  init(bar: NSWindow, over main: NSWindow) {
    self.bar = bar
    self.main = main
    super.init()
    NotificationCenter.default.addObserver(
      self, selector: #selector(update), name: NSWindow.didMoveNotification, object: bar)
    update()
  }

  /// Also to be called whenever the toolbar is laid out, by when the system may have made the ground anew.
  @objc func update() {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    // The gray is a layer that the content view adds to its own, which no API tells of. The system shows and colors it
    // again with each change, but leaves its opacity alone. If it is not found, the toolbar just stays gray.
    if let content = bar.contentView {
      for layer in content.layer?.sublayers ?? [] where layer.delegate === content { layer.opacity = 0 }
    }
    CATransaction.commit()
    // The menu bar pushes the toolbar down over what is to be read of the page, which must not show through.
    let isPushedDown = bar.frame.maxY < main.frame.maxY
    bar.backgroundColor = isPushedDown ? main.backgroundColor : .clear
  }
}
