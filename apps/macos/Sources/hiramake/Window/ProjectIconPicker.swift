import HiramakeCore
import SwiftUI

/// What stands for a project: its character or image, or a folder.
struct ProjectIconView: View {
  let icon: String?

  var body: some View {
    Group {
      switch ProjectIcon(icon) {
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
struct ProjectIconPicker: View {
  enum Pick {
    /// Nil is the folder.
    case icon(ProjectIcon?)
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
    VStack(alignment: .leading, spacing: 12) {
      HStack(spacing: 8) {
        TextField("絵文字", text: $typed, prompt: Text("絵文字を入力").foregroundStyle(Flexoki.tx3))
          .labelsHidden()
          .textFieldStyle(.plain)
          .fieldBox()
          .focused($isTyping)
          .onChange(of: typed) { if let icon = ProjectIcon(typed: typed) { onPick(.icon(icon)) } }
        Button("一覧…") {
          isTyping = true
          NSApp.orderFrontCharacterPalette(nil)
        }
        .help("絵文字と記号")
      }
      LazyVGrid(columns: Array(repeating: GridItem(.fixed(28), spacing: 4), count: 8), spacing: 4) {
        ForEach(Self.emoji, id: \.self) { emoji in
          EmojiButton(emoji: emoji, isPicked: emoji == icon) { onPick(.icon(.character(emoji))) }
        }
      }
      HStack {
        Button("画像を選択…") { onPick(.file) }
        Spacer()
        Button("フォルダに戻す") { onPick(.icon(nil)) }.disabled(icon == nil)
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

extension ProjectIcon {
  /// Twice what the sidebar shows on a display with the most pixels.
  private static let pixels = 64

  /// The image that the user chooses in a dialog, made small. Nil if there is none.
  @MainActor static func fromFile() async -> ProjectIcon? {
    guard let window = NSApp.mainWindow else { return nil }
    let panel = NSOpenPanel()
    panel.allowedContentTypes = [.image]
    panel.prompt = "選択"
    guard await panel.beginSheetModal(for: window) == .OK, let file = panel.url else { return nil }
    if let icon = NSImage(contentsOf: file).flatMap(small) { return icon }
    // The sheet has to be gone before another comes.
    panel.orderOut(nil)
    await Alerts.failed("この画像は読み込めませんでした。", in: window)
    return nil
  }

  /// All of `image`, in the middle of a square.
  @MainActor private static func small(_ image: NSImage) -> ProjectIcon? {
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
