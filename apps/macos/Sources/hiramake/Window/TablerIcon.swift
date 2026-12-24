import SwiftUI

/// The icons that the sidebar has in common with the page. `tabler.ts` copies those named here into the app.
enum TablerIcon: String {
  case chevronRight = "outline/chevron-right"
  case folder = "outline/folder"
  case folderPlus = "outline/folder-plus"
  case plus = "outline/plus"
  case settings = "outline/settings"
  case star = "filled/star"
  case trash = "outline/trash"

  /// In the color of the text around it, as wide and as high as `size`.
  func image(size: CGFloat = 16) -> some View {
    Image(nsImage: template).resizable().frame(width: size, height: size)
  }

  private var template: NSImage {
    let name = "tabler-\(rawValue.replacing("/", with: "-"))"
    guard let image = Bundle.main.image(forResource: name) else { return NSImage() }
    image.isTemplate = true
    return image
  }
}
