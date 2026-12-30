import AppKit
import CoreImage.CIFilterBuiltins
import HiramakeCore
import SwiftUI
import UniformTypeIdentifiers

/// The phones that may use this Mac's hiramake, how they reach it, and what they are told of.
struct MobileSettings: View {
  @Environment(MobileStore.self) private var store
  @Environment(Preferences.self) private var preferences

  var body: some View {
    let s = preferences.language.strings
    Group {
      if let state = store.state {
        Section {
          AccessRow(state: state)
          if state.enabled {
            if let error = state.error { Notice(text: error) }
            if let pairing = store.pairing {
              PairingCard(pairing: pairing)
            } else if state.status == .ready {
              Button(s.devices.pair, icon: .qrCode) { Task { await store.startPairing() } }
            }
          }
          if let error = store.error { Notice(text: error) }
        }
        if !state.devices.isEmpty {
          Section { ForEach(state.devices) { DeviceRow(device: $0) } }
        }
        Section(s.devices.connectionHeading) {
          ConnectionRow(state: state)
          ComputerNameRow(name: state.computerName)
          NotifyRow(state: state)
        }
      } else {
        Section { Text(s.common.loading).foregroundStyle(Flexoki.tx2) }
      }
    }
    .task { await store.follow() }
    .onDisappear(perform: store.stopPairing)
  }
}

private struct AccessRow: View {
  @Environment(MobileStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let state: MobileState
  /// What the user has just set, until the server has it.
  @State private var isOn: Bool?

  var body: some View {
    let s = preferences.language.strings.devices
    HStack(spacing: 10) {
      Text(s.mobileAccess)
      StatusLabel(status: state.status)
      Spacer()
      SettingSwitch(s.mobileAccess, isOn: Binding(get: { isOn ?? state.enabled }, set: set)).labelsHidden()
    }
    // The first phone is what it is turned on for.
    .onChange(of: state.status) { before, status in
      if before == .starting, status == .ready, state.devices.isEmpty { Task { await store.startPairing() } }
    }
  }

  private func set(_ next: Bool) {
    isOn = next
    Task {
      await store.save(.enabled(next))
      isOn = nil
    }
  }
}

private struct StatusLabel: View {
  @Environment(Preferences.self) private var preferences
  let status: MobileState.Status

  var body: some View {
    let s = preferences.language.strings.devices
    switch status {
    case .off: EmptyView()
    case .starting: label(s.starting, Flexoki.tx2)
    case .ready: label(s.ready, Flexoki.gr)
    case .failed: label(s.failed, Flexoki.re)
    }
  }

  private func label(_ text: String, _ color: Color) -> some View {
    HStack(spacing: 5) {
      Circle().fill(color).frame(width: 6, height: 6)
      Text(text).font(.subheadline)
    }
    .foregroundStyle(color)
  }
}

private struct PairingCard: View {
  @Environment(MobileStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let pairing: Pairing
  @State private var isCopied = false

  var body: some View {
    let s = preferences.language.strings
    TimelineView(.periodic(from: .now, by: 1)) { context in
      let left = pairing.timeLeft(at: max(context.date, .now))
      HStack(alignment: .center, spacing: 20) {
        QRCode(text: pairing.link)
          .opacity(left == nil ? 0.15 : 1)
          .accessibilityLabel(s.devices.pairCode)
        VStack(alignment: .leading, spacing: 8) {
          Text(s.devices.pair).font(.headline)
          Text(s.devices.pairHint).foregroundStyle(Flexoki.tx2)
          Label(left.map { s.devices.pairExpires(time: $0) } ?? s.devices.pairExpired, icon: .clock, size: 14)
            .font(.subheadline.monospacedDigit())
            .foregroundStyle(Flexoki.tx2)
          HStack(spacing: 8) {
            if left != nil {
              Button(isCopied ? s.devices.copied : s.devices.copyLink) {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(pairing.link, forType: .string)
                isCopied = true
              }
            }
            Button(s.devices.newCode) { Task { await store.startPairing() } }
            Button(s.common.close, action: store.stopPairing)
          }
          .padding(.top, 4)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .padding(.vertical, 6)
    }
    .task(id: isCopied) {
      guard isCopied, (try? await Task.sleep(for: .seconds(2))) != nil else { return }
      isCopied = false
    }
    .onChange(of: pairing) { isCopied = false }
  }
}

/// Dark on light in either theme, as not every camera reads the other way around.
private struct QRCode: View {
  let text: String

  var body: some View {
    Group {
      if let image = Self.image(text) {
        Image(decorative: image, scale: 1).interpolation(.none).resizable()
      }
    }
    .frame(width: 148, height: 148)
    .padding(10)
    .background(.white, in: .rect(cornerRadius: 10))
    .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Flexoki.ui2) }
    .accessibilityElement()
    .accessibilityAddTraits(.isImage)
  }

  private static func image(_ text: String) -> CGImage? {
    let filter = CIFilter.qrCodeGenerator()
    filter.message = Data(text.utf8)
    filter.correctionLevel = "L"
    return filter.outputImage.flatMap { CIContext().createCGImage($0, from: $0.extent) }
  }
}

private struct DeviceRow: View {
  @Environment(MobileStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let device: MobileDevice
  @State private var isRenaming = false
  @State private var isRemoving = false
  @State private var name = ""

  var body: some View {
    let language = preferences.language
    let s = language.strings
    let format = Date.FormatStyle(locale: language.locale).month().day().hour().minute()
    let times = [
      s.devices.lastSeen(time: device.lastSeenAt.formatted(format)),
      s.devices.pairedAt(time: device.pairedAt.formatted(format)),
    ]
    HStack(spacing: 12) {
      PageIcon.phone.image(size: 18).foregroundStyle(Flexoki.tx2).accessibilityHidden(true)
      SettingRow(device.name, times.joined(separator: "　")) {
        HStack(spacing: 8) {
          Button(s.devices.rename) {
            name = device.name
            isRenaming = true
          }
          Button(s.common.delete) { isRemoving = true }
        }
      }
    }
    .alert(s.devices.rename, isPresented: $isRenaming) {
      TextField(s.devices.deviceName, text: $name)
      Button(s.devices.save) { Task { await store.rename(device, to: name) } }
      Button(s.common.cancel, role: .cancel) {}
    }
    .alert(s.devices.removeTitle(name: device.name), isPresented: $isRemoving) {
      Button(s.common.delete, role: .destructive) { Task { await store.remove(device) } }
      Button(s.common.cancel, role: .cancel) {}
    } message: {
      Text(s.devices.removeMessage)
    }
  }
}

/// A setting that says in short what it is, and opens for the rest.
private struct FoldedRow<Content: View>: View {
  let title: String
  let value: String
  @ViewBuilder let content: Content
  @State private var isOpen = false

  var body: some View {
    Button {
      isOpen.toggle()
    } label: {
      HStack(spacing: 8) {
        Text(title)
        Spacer()
        Text(value).foregroundStyle(Flexoki.tx2).lineLimit(1).truncationMode(.middle)
        PageIcon.chevronDown.image(size: 12)
          .foregroundStyle(Flexoki.tx3)
          .rotationEffect(.degrees(isOpen ? 180 : 0))
      }
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityValue(value)
    if isOpen { content }
  }
}

private struct ConnectionRow: View {
  @Environment(Preferences.self) private var preferences
  let state: MobileState

  var body: some View {
    let language = preferences.language
    let s = language.strings.devices
    FoldedRow(title: s.connection, value: state.connectionLabel(in: language)) {
      way(s.localNetwork, state.local ?? s.localNetworkMissing, isThere: state.local != nil)
      way(
        "Tailscale", state.tailscale.map { "\($0)\n\(s.tailscaleHint)" } ?? s.tailscaleMissing,
        isThere: state.tailscale != nil)
    }
  }

  private func way(_ title: String, _ description: String, isThere: Bool) -> some View {
    SettingRow(title, description) {
      if isThere && state.status == .ready { StatusLabel(status: .ready) }
    }
    .textSelection(.enabled)
  }
}

private struct ComputerNameRow: View {
  @Environment(MobileStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let name: String
  @State private var typed: String?
  @FocusState private var isTyping: Bool

  var body: some View {
    let s = preferences.language.strings.devices
    FoldedRow(title: s.computerName, value: name) {
      TextField(s.computerName, text: Binding(get: { typed ?? name }, set: { typed = $0 }))
        .labelsHidden()
        .textFieldStyle(.plain)
        .fieldBox()
        .focused($isTyping)
        .onSubmit(save)
        .onChange(of: isTyping) { if !isTyping { save() } }
        .onDisappear(perform: save)
    }
  }

  private func save() {
    guard let typed, typed != name else { return }
    Task {
      await store.save(.computerName(typed))
      self.typed = nil
    }
  }
}

private struct NotifyRow: View {
  @Environment(MobileStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let state: MobileState
  @State private var isAddingKey = false

  var body: some View {
    let language = preferences.language
    let s = language.strings
    FoldedRow(title: s.devices.notify, value: MobileState.notifyLabel(state.notifyAfter, in: language)) {
      SettingRow(s.devices.notifyWhen, nil) {
        OptionPicker(
          s.devices.notifyWhen,
          selection: Binding(get: { state.notifyAfter }, set: { next in Task { await store.save(.notifyAfter(next)) } }),
          options: MobileState.notifyChoices
        ) { MobileState.notifyLabel($0, in: language) }
      }
      SettingRow(s.devices.pushKey, state.pushKey?.keyId ?? s.devices.pushKeyHint) {
        if state.pushKey == nil {
          Button(s.devices.pushKeyAdd) { isAddingKey = true }
        } else {
          Button(s.common.delete) { Task { await store.save(.removePushKey) } }
        }
      }
      .sheet(isPresented: $isAddingKey) { PushKeyForm() }
    }
  }
}

/// Takes the key from the file as Apple gives it, `AuthKey_<key ID>.p8`.
private struct PushKeyForm: View {
  @Environment(MobileStore.self) private var store
  @Environment(Preferences.self) private var preferences
  @Environment(\.dismiss) private var dismiss
  @State private var key: String?
  @State private var fileName = ""
  @State private var keyId = ""
  @State private var teamId = ""
  @State private var isPicking = false
  @State private var error: String?

  var body: some View {
    let s = preferences.language.strings
    VStack(alignment: .leading, spacing: 14) {
      Text(s.devices.pushKey).font(.headline)
      HStack {
        Text(key == nil ? "AuthKey_XXXXXXXXXX.p8" : fileName)
          .foregroundStyle(key == nil ? Flexoki.tx3 : Flexoki.tx).lineLimit(1).truncationMode(.middle)
        Spacer()
        Button(s.repository.pickFolderPrompt) { isPicking = true }
      }
      field(s.devices.pushKeyId, text: $keyId)
      field(s.devices.pushTeamId, text: $teamId)
      if let error { Notice(text: error) }
      HStack {
        Spacer()
        Button(s.common.cancel) { dismiss() }.keyboardShortcut(.cancelAction)
        Button(s.devices.save, action: save)
          .keyboardShortcut(.defaultAction)
          .disabled(key == nil || keyId.isEmpty || teamId.isEmpty)
      }
    }
    .padding(20)
    .frame(width: 380)
    .background(Flexoki.bg)
    .foregroundStyle(Flexoki.tx)
    .fileImporter(isPresented: $isPicking, allowedContentTypes: [UTType(filenameExtension: "p8") ?? .data]) { result in
      guard case .success(let file) = result else { return }
      read(file)
    }
  }

  private func field(_ title: String, text: Binding<String>) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(title).font(.subheadline).foregroundStyle(Flexoki.tx2)
      TextField(title, text: text).labelsHidden().textFieldStyle(.plain).font(.body.monospaced()).fieldBox()
    }
  }

  private func read(_ file: URL) {
    guard let text = try? String(contentsOf: file, encoding: .utf8) else {
      error = preferences.language.strings.devices.pushKeyUnreadable
      return
    }
    error = nil
    key = text
    fileName = file.lastPathComponent
    let stem = file.deletingPathExtension().lastPathComponent
    if stem.hasPrefix("AuthKey_") { keyId = String(stem.dropFirst("AuthKey_".count)) }
  }

  private func save() {
    guard let key else { return }
    Task {
      if await store.save(.pushKey(keyId: keyId, teamId: teamId, key: key)) { dismiss() } else { error = store.error }
    }
  }
}
