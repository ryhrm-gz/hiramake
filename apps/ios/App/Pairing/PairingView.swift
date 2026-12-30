import AVFoundation
import HiramakeCore
import SwiftUI

/// Pairs the phone: by the code that the Mac shows, or by the link behind it.
struct PairingView: View {
  @Environment(AppModel.self) private var app
  @Environment(Preferences.self) private var preferences
  @State private var isScanning = false

  var body: some View {
    let s = preferences.language.strings
    VStack(spacing: 28) {
      Spacer()
      PageIcon.qrCode.image(size: 56).foregroundStyle(Flexoki.tx2).accessibilityHidden(true)
      Text(s.phone.scanHint)
        .multilineTextAlignment(.center)
        .foregroundStyle(Flexoki.tx2)
        .fixedSize(horizontal: false, vertical: true)
      Spacer()
      VStack(spacing: 12) {
        if app.isPairing {
          HStack(spacing: 10) {
            LoadingIcon(size: 18)
            Text(s.phone.pairing).foregroundStyle(Flexoki.tx2)
          }
          .frame(minHeight: 112)
        } else {
          Button(s.phone.scan) { isScanning = true }.buttonStyle(WideButtonStyle())
          Button(s.phone.pasteLink, action: paste).buttonStyle(WideButtonStyle(isQuiet: true))
        }
      }
    }
    .padding(.horizontal, 24)
    .padding(.bottom, 16)
    .fullScreenCover(isPresented: $isScanning) {
      ScannerView {
        isScanning = false
        pair($0)
      }
    }
    .pairingAlert()
  }

  private func paste() {
    guard let text = UIPasteboard.general.string else { return }
    pair(text)
  }

  private func pair(_ text: String) { Task { await app.pair(with: text) } }
}

extension View {
  /// Why the phone could not be paired.
  fileprivate func pairingAlert() -> some View { modifier(PairingAlert()) }
}

private struct PairingAlert: ViewModifier {
  @Environment(AppModel.self) private var app
  @Environment(Preferences.self) private var preferences

  func body(content: Content) -> some View {
    let s = preferences.language.strings
    content.alert(
      s.phone.pairFailed,
      isPresented: Binding { app.pairingError != nil } set: { if !$0 { app.pairingError = nil } },
      presenting: app.pairingError
    ) { _ in
      Button(s.common.ok) {}
    } message: {
      Text($0)
    }
  }
}

/// The Mac no longer lets the phone in.
struct UnpairedView: View {
  @Environment(AppModel.self) private var app
  @Environment(Preferences.self) private var preferences

  var body: some View {
    let s = preferences.language.strings.phone
    StatusScreen(title: s.unpaired, hint: s.unpairedHint) {
      Button(s.scan) { app.startOver() }.buttonStyle(WideButtonStyle())
    }
  }
}

/// Until the Mac answers.
struct ConnectingView: View {
  @Environment(AppModel.self) private var app
  @Environment(Preferences.self) private var preferences

  var body: some View {
    let s = preferences.language.strings.phone
    let name = app.mac?.name ?? "Mac"
    if app.phase == .unreachable {
      StatusScreen(title: s.unreachable(name: name), hint: s.unreachableHint, isBusy: true) {
        Button(s.unpair, role: .destructive) { Task { await unpair(name) } }.foregroundStyle(Flexoki.reTx)
      }
    } else {
      StatusScreen(title: s.connecting(name: name), isBusy: true) {}
    }
  }

  private func unpair(_ name: String) async {
    let s = preferences.language.strings.phone
    guard await Dialogs.confirm(
      s.unpairTitle(name: name), nil, action: s.unpairConfirm, isDestructive: true, in: preferences.language)
    else { return }
    await app.unpair()
  }
}

private struct StatusScreen<Actions: View>: View {
  let title: String
  var hint: String?
  var isBusy = false
  @ViewBuilder let actions: Actions

  var body: some View {
    VStack(spacing: 12) {
      Spacer()
      if isBusy { LoadingIcon(size: 28).padding(.bottom, 12) }
      Text(title).font(.headline).multilineTextAlignment(.center)
      if let hint { Text(hint).font(.subheadline).foregroundStyle(Flexoki.tx2).multilineTextAlignment(.center) }
      Spacer()
      actions
    }
    .padding(.horizontal, 24)
    .padding(.bottom, 16)
    .frame(maxWidth: .infinity)
    .background(Flexoki.side.ignoresSafeArea())
  }
}

/// The camera, until it sees a pairing code.
private struct ScannerView: View {
  @Environment(Preferences.self) private var preferences
  @Environment(\.dismiss) private var dismiss
  let onFound: (String) -> Void
  @State private var isAllowed: Bool?

  var body: some View {
    let s = preferences.language.strings
    ZStack {
      Color.black.ignoresSafeArea()
      if isAllowed == true {
        CodeScanner(onFound: onFound).ignoresSafeArea()
        RoundedRectangle(cornerRadius: 28).strokeBorder(.white, lineWidth: 3).frame(width: 250, height: 250)
          .accessibilityHidden(true)
      } else if isAllowed == false {
        VStack(spacing: 12) {
          Text(s.phone.cameraDenied).font(.headline)
          Text(s.phone.cameraDeniedHint).font(.subheadline).opacity(0.7)
          Button(s.phone.openSettings) {
            UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!)
          }
          .padding(.top, 8)
          .underline()
        }
        .multilineTextAlignment(.center)
        .foregroundStyle(.white)
        .padding(32)
      }
    }
    .overlay(alignment: .topTrailing) {
      Button { dismiss() } label: {
        PageIcon.close.image(size: 24).foregroundStyle(.white).frame(width: 52, height: 52).contentShape(.rect)
      }
      .accessibilityLabel(s.common.close)
      .padding(8)
    }
    .task { isAllowed = await AVCaptureDevice.requestAccess(for: .video) }
  }
}

private struct CodeScanner: UIViewRepresentable {
  let onFound: (String) -> Void

  func makeUIView(context: Context) -> ScannerPreview { ScannerPreview(onFound: onFound) }

  func updateUIView(_ view: ScannerPreview, context: Context) {}

  static func dismantleUIView(_ view: ScannerPreview, coordinator: ()) { view.stop() }
}

private final class ScannerPreview: UIView, AVCaptureMetadataOutputObjectsDelegate {
  private let onFound: (String) -> Void
  private let session = AVCaptureSession()
  /// Starting and stopping takes a while.
  private let queue = DispatchQueue(label: "com.hiramake.scanner")
  private var hasFound = false

  override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }

  init(onFound: @escaping (String) -> Void) {
    self.onFound = onFound
    super.init(frame: .zero)
    let output = AVCaptureMetadataOutput()
    guard let camera = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: camera),
      session.canAddInput(input), session.canAddOutput(output)
    else { return }
    session.addInput(input)
    session.addOutput(output)
    output.setMetadataObjectsDelegate(self, queue: .main)
    output.metadataObjectTypes = [.qr]
    let preview = layer as! AVCaptureVideoPreviewLayer
    preview.session = session
    preview.videoGravity = .resizeAspectFill
    let start = Capture(session: session)
    queue.async { start.session.startRunning() }
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  func stop() {
    let end = Capture(session: session)
    queue.async { end.session.stopRunning() }
  }

  /// The session may be started and stopped from any thread.
  private nonisolated struct Capture: @unchecked Sendable { let session: AVCaptureSession }

  nonisolated func metadataOutput(
    _ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection
  ) {
    let codes = objects.compactMap { ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }
    MainActor.assumeIsolated {
      // Any other code in sight is not meant.
      guard !hasFound, let link = codes.first(where: { PairingLink($0) != nil }) else { return }
      hasFound = true
      UINotificationFeedbackGenerator().notificationOccurred(.success)
      onFound(link)
    }
  }
}
