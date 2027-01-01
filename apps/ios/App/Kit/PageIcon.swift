import HiramakeCore
import SwiftUI

/// The page's icons that the app shows too. `assets.ts` copies those named here into `Assets.xcassets`.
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
  case clockPause = "clock-pause"
  case close = "close"
  case cloudUpload = "cloud-upload"
  case code = "code"
  case copy = "copy"
  case cube = "cube"
  case dots = "dots"
  case file = "file"
  case fileDiff = "file-diff"
  case flag = "flag"
  case folder = "folder"
  case folderPlus = "folder-plus"
  case gitBranch = "git-branch"
  case gitCommit = "git-commit"
  case gitMerge = "git-merge"
  case gitPullRequest = "git-pull-request"
  case gitPullRequestDraft = "git-pull-request-draft"
  case history = "history"
  case home = "home"
  case listCheck = "list-check"
  case lock = "lock"
  case message = "message"
  case note = "note"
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
  case stack = "stack"
  case stop = "stop"
  case terminal = "terminal"
  case trash = "trash"
  case wand = "wand"

  /// In the color of the text around it, as wide and as high as `size`.
  func image(size: CGFloat = 20) -> some View {
    Image(asset).resizable().frame(width: size, height: size)
  }

  /// For what draws an image at its own size, as menus do.
  var uiImage: UIImage { UIImage(named: asset) ?? UIImage() }

  private var asset: String { "icon-\(rawValue)" }
}

extension Label where Title == Text, Icon == Image {
  init(_ title: String, icon: PageIcon) {
    self.init { Text(title) } icon: { Image(uiImage: icon.uiImage) }
  }
}

extension Button where Label == SwiftUI.Label<Text, Image> {
  init(_ title: String, icon: PageIcon, role: ButtonRole? = nil, action: @escaping () -> Void) {
    self.init(role: role, action: action) {
      Label {
        Text(title)
      } icon: {
        // A menu colors only the text of what deletes something.
        Image(uiImage: role == .destructive ? icon.uiImage.withTintColor(.systemRed, renderingMode: .alwaysOriginal) : icon.uiImage)
      }
    }
  }
}

extension ProviderKind {
  /// The official file, which no brand lets anyone alter. Grok's is in one color, that of the text around it.
  var logo: UIImage { UIImage(named: rawValue) ?? UIImage() }
}

struct ProviderLogo: View {
  let provider: ProviderKind
  var size: CGFloat = 18

  var body: some View {
    Image(uiImage: provider.logo).resizable().scaledToFit().frame(width: size, height: size)
      .accessibilityLabel(provider.label)
  }
}
