import SwiftUI

/// The icons that the sidebar, the composer, the git button and the app's own menus have in common with the page. `tabler.ts` copies
/// those named here into the app.
enum TablerIcon: String {
  case arrowDown = "outline/arrow-down"
  case arrowUp = "outline/arrow-up"
  case bolt = "outline/bolt"
  case check = "outline/check"
  case chevronDown = "outline/chevron-down"
  case chevronRight = "outline/chevron-right"
  case close = "outline/x"
  case cloudUpload = "outline/cloud-upload"
  case cube = "outline/cube"
  case file = "outline/file"
  case folder = "outline/folder"
  case folderPlus = "outline/folder-plus"
  case gitCommit = "outline/git-commit"
  case gitMerge = "outline/git-merge"
  case gitPullRequest = "outline/git-pull-request"
  case plus = "outline/plus"
  case quote = "outline/blockquote"
  case settings = "outline/settings"
  case star = "filled/star"
  case trash = "outline/trash"
  case wand = "outline/wand"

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
