import SwiftUI

/// The icons that the sidebar, the composer and the menu of a model have in common with the page. `tabler.ts` copies
/// those named here into the app.
enum TablerIcon: String {
  case arrowUp = "outline/arrow-up"
  case bolt = "outline/bolt"
  case check = "outline/check"
  case chevronDown = "outline/chevron-down"
  case chevronRight = "outline/chevron-right"
  case close = "outline/x"
  case cube = "outline/cube"
  case file = "outline/file"
  case folder = "outline/folder"
  case folderPlus = "outline/folder-plus"
  case plus = "outline/plus"
  case settings = "outline/settings"
  case star = "filled/star"
  case trash = "outline/trash"

  /// In the color of the text around it, as wide and as high as `size`.
  func image(size: CGFloat = 16) -> some View {
    Image(nsImage: nsImage).resizable().frame(width: size, height: size)
  }

  var nsImage: NSImage {
    let name = "tabler-\(rawValue.replacing("/", with: "-"))"
    guard let image = Bundle.main.image(forResource: name) else { return NSImage() }
    image.isTemplate = true
    return image
  }
}
