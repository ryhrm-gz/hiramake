import SwiftUI

/// The page's icons that the app shows too, in its windows and menus. `pageIcons.ts` copies those named here into the
/// app.
enum PageIcon: String {
  case alertTriangle = "alert-triangle"
  case arrowDown = "arrow-down"
  case arrowUp = "arrow-up"
  case bell = "bell"
  case bolt = "bolt"
  case check = "check"
  case chevronDown = "chevron-down"
  case chevronLeft = "chevron-left"
  case chevronRight = "chevron-right"
  case close = "close"
  case cloudUpload = "cloud-upload"
  case code = "code"
  case copy = "copy"
  case cube = "cube"
  case file = "file"
  case fileDiff = "file-diff"
  case folder = "folder"
  case folderPlus = "folder-plus"
  case gitBranch = "git-branch"
  case gitCommit = "git-commit"
  case gitMerge = "git-merge"
  case gitPullRequest = "git-pull-request"
  case history = "history"
  case maximize = "maximize"
  case message = "message"
  case minimize = "minimize"
  case panelLeft = "panel-left"
  case panelRight = "panel-right"
  case play = "play"
  case playCircle = "play-circle"
  case plus = "plus"
  case quote = "quote"
  case settings = "settings"
  case sparkles = "sparkles"
  case stack = "stack"
  case star = "star"
  case terminal = "terminal"
  case trash = "trash"
  case wand = "wand"

  /// In the color of the text around it, as wide and as high as `size`.
  func image(size: CGFloat = 16) -> some View {
    Image(nsImage: nsImage()).resizable().frame(width: size, height: size)
  }

  /// For what draws an image at its own size, as menus and toolbars do.
  func nsImage(size: CGFloat = 16) -> NSImage {
    // A copy, as the bundle hands out the same image each time.
    guard let image = Bundle.main.image(forResource: "icon-\(rawValue)")?.copy() as? NSImage else { return NSImage() }
    image.size = NSSize(width: size, height: size)
    image.isTemplate = true
    return image
  }
}

extension Label where Title == Text, Icon == Image {
  init(_ title: String, icon: PageIcon, size: CGFloat = 16) {
    self.init {
      Text(title)
    } icon: {
      Image(nsImage: icon.nsImage(size: size))
    }
  }
}

extension Button where Label == SwiftUI.Label<Text, Image> {
  init(
    _ title: String, icon: PageIcon, size: CGFloat = 16, role: ButtonRole? = nil, action: @escaping () -> Void
  ) {
    self.init(role: role, action: action) { Label(title, icon: icon, size: size) }
  }
}
