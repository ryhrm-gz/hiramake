import SwiftUI

/// The page's icons that the app shows too, in its windows and menus. `pageIcons.ts` copies those named here into the
/// app.
enum PageIcon: String {
  case alertTriangle = "alert-triangle"
  case arrowDown = "arrow-down"
  case arrowUp = "arrow-up"
  case bell = "bell"
  case bolt = "bolt"
  case braces = "braces"
  case check = "check"
  case chevronDown = "chevron-down"
  case chevronLeft = "chevron-left"
  case chevronRight = "chevron-right"
  case clock = "clock"
  case clockPause = "clock-pause"
  case close = "close"
  case cloudUpload = "cloud-upload"
  case code = "code"
  case copy = "copy"
  case cube = "cube"
  case file = "file"
  case fileDiff = "file-diff"
  case filter = "filter"
  case flag = "flag"
  case folder = "folder"
  case folderPlus = "folder-plus"
  case gauge = "gauge"
  case gitBranch = "git-branch"
  case gitCommit = "git-commit"
  case gitMerge = "git-merge"
  case gitPullRequest = "git-pull-request"
  case gitPullRequestDraft = "git-pull-request-draft"
  case history = "history"
  case home = "home"
  case keyboard = "keyboard"
  case listCheck = "list-check"
  case lock = "lock"
  case message = "message"
  case note = "note"
  case panelLeft = "panel-left"
  case pencil = "pencil"
  case phone = "phone"
  case photo = "photo"
  case play = "play"
  case playCircle = "play-circle"
  case plus = "plus"
  case pulse = "pulse"
  case qrCode = "qr-code"
  case question = "question"
  case quote = "quote"
  case refresh = "refresh"
  case settings = "settings"
  case sparkles = "sparkles"
  case squareArrowRight = "square-arrow-right"
  case squarePlus = "square-plus"
  case stack = "stack"
  case stop = "stop"
  case terminal = "terminal"
  case trash = "trash"
  case wand = "wand"

  /// In the color of the text around it, as wide and as high as `size`.
  @MainActor func image(size: CGFloat = 16) -> some View {
    Image(nsImage: nsImage()).resizable().frame(width: size, height: size)
  }

  /// For what draws an image at its own size, as menus do. It is the same one each time, so nothing may change it.
  @MainActor func nsImage(size: CGFloat = 16) -> NSImage {
    if let image = Self.images[self]?[size] { return image }
    let image = load(size: size)
    Self.images[self, default: [:]][size] = image
    return image
  }

  /// One that no other has, with what VoiceOver is to say of it.
  func nsImage(size: CGFloat, label: String) -> NSImage {
    let image = load(size: size)
    image.accessibilityDescription = label
    return image
  }

  /// By their sizes. A list has an icon many times over, and each time the file would be read again.
  @MainActor private static var images: [PageIcon: [CGFloat: NSImage]] = [:]

  private func load(size: CGFloat) -> NSImage {
    // A copy, as the bundle hands out the same image each time.
    guard let image = Bundle.main.image(forResource: "icon-\(rawValue)")?.copy() as? NSImage else { return NSImage() }
    image.size = NSSize(width: size, height: size)
    image.isTemplate = true
    return image
  }
}

@MainActor extension Label where Title == Text, Icon == Image {
  init(_ title: String, icon: PageIcon, size: CGFloat = 16) {
    self.init {
      Text(title)
    } icon: {
      Image(nsImage: icon.nsImage(size: size))
    }
  }
}

@MainActor extension Button where Label == SwiftUI.Label<Text, Image> {
  init(_ title: String, icon: PageIcon, size: CGFloat = 16, action: @escaping () -> Void) {
    self.init(action: action) { Label(title, icon: icon, size: size) }
  }
}
