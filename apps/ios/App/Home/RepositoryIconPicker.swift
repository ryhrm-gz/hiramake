import HiramakeCore
import PhotosUI
import SwiftUI

/// What stands for a repository: its character or image, or a folder.
struct RepositoryIconView: View {
  let icon: String?
  var size: CGFloat = 20

  var body: some View {
    Group {
      switch RepositoryIcon(icon) {
      case .image(let png):
        if let image = UIImage(data: png) {
          Image(uiImage: image).resizable().interpolation(.high).clipShape(.rect(cornerRadius: size / 5))
        } else {
          PageIcon.folder.image(size: size)
        }
      case .character(let character): Text(character).font(.system(size: size * 0.8)).fixedSize()
      case nil: PageIcon.folder.image(size: size)
      }
    }
    .frame(width: size, height: size)
  }
}

/// Offers emoji, a field for any other, an image, and the folder again.
struct RepositoryIconPicker: View {
  @Environment(Preferences.self) private var preferences
  @Environment(\.dismiss) private var dismiss
  let icon: String?
  /// Nil is the folder.
  let onPick: (RepositoryIcon?) -> Void
  @State private var typed = ""
  @State private var photo: PhotosPickerItem?

  /// As in the Mac's app.
  private static let emoji = [
    "🚀", "⭐️", "🔥", "⚡️", "💡", "🎨", "🎯", "🎮",
    "📦", "📚", "📝", "📊", "📱", "💻", "🌐", "🔒",
    "🛠️", "🧪", "🤖", "🛒", "💬", "🎵", "🏠", "🌱",
  ]

  var body: some View {
    let s = preferences.language.strings
    SheetFrame(title: s.sidebar.changeIcon.replacing("…", with: "")) {
      ScrollView {
        VStack(spacing: 20) {
          TextField(s.repositoryIcon.emoji, text: $typed, prompt: Text(s.repositoryIcon.emojiPrompt))
            .padding(.horizontal, 14)
            .frame(minHeight: 46)
            .background(Flexoki.card, in: .rect(cornerRadius: 12))
            .onChange(of: typed) { if let icon = RepositoryIcon(typed: typed) { pick(icon) } }
          LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 6), spacing: 4) {
            ForEach(Self.emoji, id: \.self) { emoji in
              Button {
                pick(.character(emoji))
              } label: {
                Text(emoji).font(.title).frame(maxWidth: .infinity, minHeight: 50)
                  .background(emoji == icon ? Flexoki.ui2 : .clear, in: .rect(cornerRadius: 10))
              }
              .accessibilityAddTraits(emoji == icon ? .isSelected : [])
            }
          }
          VStack(spacing: 12) {
            PhotosPicker(selection: $photo, matching: .images) { Text(s.repositoryIcon.chooseImage) }
              .buttonStyle(WideButtonStyle(isQuiet: true))
            if icon != nil {
              Button(s.repositoryIcon.reset) { pick(nil) }.buttonStyle(WideButtonStyle(isQuiet: true))
            }
          }
        }
        .padding(20)
      }
      .background(Flexoki.side.ignoresSafeArea())
    }
    .onChange(of: photo) { if let photo { Task { await pick(photo) } } }
    .presentationDetents([.medium, .large])
  }

  private func pick(_ icon: RepositoryIcon?) {
    onPick(icon)
    dismiss()
  }

  private func pick(_ photo: PhotosPickerItem) async {
    if let data = try? await photo.loadTransferable(type: Data.self), let icon = UIImage(data: data).flatMap(Self.small) {
      return pick(icon)
    }
    self.photo = nil
    await Dialogs.tell(preferences.language.strings.repositoryIcon.loadFailed, in: preferences.language)
  }

  /// All of `image`, in the middle of a square, as small as the Mac's app makes it.
  private static func small(_ image: UIImage) -> RepositoryIcon? {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let side = 64.0
    let scale = side / max(image.size.width, image.size.height, 1)
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    let png = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).pngData { _ in
      image.draw(in: CGRect(x: (side - size.width) / 2, y: (side - size.height) / 2, width: size.width, height: size.height))
    }
    return .image(png)
  }
}
