import HiramakeCore
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The menu that adds files to a message, and what it opens.
struct AttachButton: View {
  @Environment(Preferences.self) private var preferences
  let add: ([DraftFile]) -> Void
  @State private var isTakingPhoto = false
  @State private var isPickingPhotos = false
  @State private var isPickingFiles = false
  @State private var photos: [PhotosPickerItem] = []

  var body: some View {
    let s = preferences.language.strings
    Menu {
      if UIImagePickerController.isSourceTypeAvailable(.camera) {
        Button(s.phone.takePhoto) { isTakingPhoto = true }
      }
      Button(s.phone.choosePhotos) { isPickingPhotos = true }
      Button(s.phone.chooseFiles) { isPickingFiles = true }
    } label: {
      RoundLabel(tone: .quiet) { PageIcon.plus.image(size: 20) }
    }
    .accessibilityLabel(s.composer.attachFiles)
    .photosPicker(isPresented: $isPickingPhotos, selection: $photos, matching: .images)
    .onChange(of: photos) {
      guard !photos.isEmpty else { return }
      let picked = photos
      photos = []
      Task { add(await picked.files()) }
    }
    .fileImporter(isPresented: $isPickingFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) {
      if case .success(let urls) = $0 { add(urls.compactMap(DraftFile.imported)) }
    }
    .fullScreenCover(isPresented: $isTakingPhoto) {
      Camera { image in
        isTakingPhoto = false
        if let file = image.flatMap(DraftFile.photo) { add([file]) }
      }
      .ignoresSafeArea()
    }
  }
}

private struct Camera: UIViewControllerRepresentable {
  /// Nil if the user went back.
  let onEnd: (UIImage?) -> Void

  func makeCoordinator() -> Coordinator { Coordinator(onEnd: onEnd) }

  func makeUIViewController(context: Context) -> UIImagePickerController {
    let picker = UIImagePickerController()
    picker.sourceType = .camera
    picker.delegate = context.coordinator
    return picker
  }

  func updateUIViewController(_ picker: UIImagePickerController, context: Context) {}

  final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    private let onEnd: (UIImage?) -> Void

    init(onEnd: @escaping (UIImage?) -> Void) { self.onEnd = onEnd }

    func imagePickerController(
      _ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
      onEnd(info[.originalImage] as? UIImage)
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { onEnd(nil) }
  }
}

extension [PhotosPickerItem] {
  /// In a form that agents can see: a phone's own photos are HEIC.
  fileprivate func files() async -> [DraftFile] {
    var files: [DraftFile] = []
    for item in self {
      guard let data = try? await item.loadTransferable(type: Data.self) else { continue }
      let seen: [UTType] = [.png, .gif, .webP]
      if let type = item.supportedContentTypes.first(where: seen.contains), let end = type.preferredFilenameExtension {
        files.append(DraftFile(name: "\(DraftFile.photoName).\(end)", content: .data(data)))
      } else if let file = UIImage(data: data).flatMap(DraftFile.photo) {
        files.append(file)
      }
    }
    return files
  }
}

extension DraftFile {
  /// The most that is of use to an agent, in pixels.
  private static let longestSide = 2048.0

  fileprivate static var photoName: String {
    "photo-\(Date.now.formatted(Date.ISO8601FormatStyle(timeZone: .current).year().month().day().time(includingFractionalSeconds: false).timeSeparator(.omitted)))"
  }

  static func photo(_ image: UIImage) -> DraftFile? {
    let pixels = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
    let scale = min(1, longestSide / max(pixels.width, pixels.height, 1))
    let size = CGSize(width: (pixels.width * scale).rounded(), height: (pixels.height * scale).rounded())
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let jpeg = UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.85) { _ in
      image.draw(in: CGRect(origin: .zero, size: size))
    }
    return DraftFile(name: "\(photoName).jpg", content: .data(jpeg))
  }

  /// Read right now, as the app may read it only until then.
  fileprivate static func imported(_ url: URL) -> DraftFile? {
    let isScoped = url.startAccessingSecurityScopedResource()
    defer { if isScoped { url.stopAccessingSecurityScopedResource() } }
    return (try? Data(contentsOf: url, options: .mappedIfSafe)).map {
      DraftFile(name: url.lastPathComponent, content: .data($0))
    }
  }
}
