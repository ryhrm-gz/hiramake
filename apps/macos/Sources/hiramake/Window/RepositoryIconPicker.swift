import HiramakeCore
import SwiftUI

/// What stands for a repository: its character or image, or a folder.
struct RepositoryIconView: View {
  let icon: String?

  var body: some View {
    Group {
      switch RepositoryIcon(icon) {
      case .image(let png):
        if let image = Self.image(png) {
          Image(nsImage: image).resizable().interpolation(.high).clipShape(.rect(cornerRadius: 3))
        } else {
          PageIcon.folder.image()
        }
      case .character(let character): Text(character).font(.system(size: 13)).fixedSize()
      case nil: PageIcon.folder.image()
      }
    }
    .frame(width: 16, height: 16)
  }

  /// Read once: a row is drawn each time the pointer comes or goes.
  private static let images = NSCache<NSData, NSImage>()

  private static func image(_ png: Data) -> NSImage? {
    if let image = images.object(forKey: png as NSData) { return image }
    guard let image = NSImage(data: png) else { return nil }
    images.setObject(image, forKey: png as NSData)
    return image
  }
}

/// Offers emoji, a field for any other, an image, and the folder again.
struct RepositoryIconPicker: View {
  @Environment(Preferences.self) private var preferences

  enum Pick {
    /// Nil is the folder.
    case icon(RepositoryIcon?)
    /// An image that the user has yet to choose.
    case file
  }

  let icon: String?
  let onPick: (Pick) -> Void
  @State private var typed = ""
  @FocusState private var isTyping: Bool

  private static let emoji = [
    "🚀", "⭐️", "🔥", "⚡️", "💡", "🎨", "🎯", "🎮",
    "📦", "📚", "📝", "📊", "📱", "💻", "🌐", "🔒",
    "🛠️", "🧪", "🤖", "🛒", "💬", "🎵", "🏠", "🌱",
  ]

  var body: some View {
    let s = preferences.language.strings.repositoryIcon
    VStack(alignment: .leading, spacing: 12) {
      HStack(spacing: 8) {
        TextField(s.emoji, text: $typed, prompt: Text(s.emojiPrompt).foregroundStyle(Flexoki.tx3))
          .labelsHidden()
          .textFieldStyle(.plain)
          .fieldBox()
          .focused($isTyping)
          .onChange(of: typed) { if let icon = RepositoryIcon(typed: typed) { onPick(.icon(icon)) } }
        Button(s.picker) {
          isTyping = true
          NSApp.orderFrontCharacterPalette(nil)
        }
        .help(s.pickerHelp)
      }
      LazyVGrid(columns: Array(repeating: GridItem(.fixed(28), spacing: 4), count: 8), spacing: 4) {
        ForEach(Self.emoji, id: \.self) { emoji in
          EmojiButton(emoji: emoji, isPicked: emoji == icon) { onPick(.icon(.character(emoji))) }
        }
      }
      HStack {
        Button(s.chooseImage) { onPick(.file) }
        Spacer()
        Button(s.reset) { onPick(.icon(nil)) }.disabled(icon == nil)
      }
    }
    .font(.system(size: 13))
    .foregroundStyle(Flexoki.tx)
    .tint(Flexoki.tx)
    .fixedSize()
    .padding(12)
    .popoverGround()
    .onAppear { isTyping = true }
  }
}

private struct EmojiButton: View {
  let emoji: String
  let isPicked: Bool
  let action: () -> Void
  @State private var isHovered = false

  var body: some View {
    Button(action: action) {
      Text(emoji)
        .font(.system(size: 17))
        .frame(width: 28, height: 28)
        .background(isPicked ? Flexoki.ui2 : isHovered ? Flexoki.ui : .clear, in: .rect(cornerRadius: 8))
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .onHover { isHovered = $0 }
    .accessibilityAddTraits(isPicked ? .isSelected : [])
  }
}

extension RepositoryIcon {
  /// Twice what the sidebar shows on a display with the most pixels.
  private static let pixels = 64

  /// The image that the user chooses in a dialog, made small. Nil if there is none.
  @MainActor static func fromFile(in language: AppLanguage) async -> RepositoryIcon? {
    let s = language.strings
    guard let window = NSApp.mainWindow else { return nil }
    let panel = NSOpenPanel()
    panel.allowedContentTypes = [.image]
    panel.prompt = s.repository.pickFolderPrompt
    guard await panel.beginSheetModal(for: window) == .OK, let file = panel.url else { return nil }
    if let icon = NSImage(contentsOf: file).flatMap(small) { return icon }
    // The sheet has to be gone before another comes.
    panel.orderOut(nil)
    await Alerts.failed(s.repositoryIcon.loadFailed, in: window)
    return nil
  }

  /// All of `image`, in the middle of a square.
  @MainActor private static func small(_ image: NSImage) -> RepositoryIcon? {
    let side = CGFloat(pixels)
    let longest = max(image.size.width, image.size.height)
    guard longest > 0,
      let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels, bitsPerSample: 8, samplesPerPixel: 4,
        hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
      let context = NSGraphicsContext(bitmapImageRep: bitmap)
    else { return nil }
    let size = NSSize(width: image.size.width / longest * side, height: image.size.height / longest * side)
    NSGraphicsContext.saveGraphicsState()
    defer { NSGraphicsContext.restoreGraphicsState() }
    NSGraphicsContext.current = context
    context.imageInterpolation = .high
    image.draw(in: NSRect(x: (side - size.width) / 2, y: (side - size.height) / 2, width: size.width, height: size.height))
    return bitmap.representation(using: .png, properties: [:]).map { .image($0) }
  }
}
