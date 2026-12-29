import AppKit
import HiramakeCore
import SwiftUI

/// The other apps on this Mac that may use hiramake, and what their threads may do.
struct McpSettings: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let settings: ServerSettings

  var body: some View {
    let language = preferences.language
    let s = language.strings
    let mode = settings.mcpPermissionMode
    Section {
      if let connections = store.mcpConnections {
        ForEach(connections.apps) { ConnectionRow(connection: $0) }
        OtherApps(command: connections.command)
      } else {
        Text(s.common.loading).foregroundStyle(Flexoki.tx2)
      }
    } header: {
      SettingHeading(s.settings.mcpAppsHeading, s.settings.mcpAppsDescription)
    }
    Section(s.settings.mcpThreadsHeading) {
      SettingRow(s.settings.mcpPermissionMode, mode.description(in: language)) {
        OptionPicker(
          s.settings.mcpPermissionMode,
          selection: store.binding(mode) { .mcpPermissionMode($0) },
          options: McpPermissionMode.allCases
        ) { $0.label(in: language) }
      }
    }
  }
}

private struct ConnectionRow: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let connection: McpConnection

  var body: some View {
    let language = preferences.language
    let s = language.strings.settings
    // As the time since its last use goes on.
    TimelineView(.everyMinute) { context in
      SettingRow(connection.name, connection.status(at: max(context.date, .now), in: language)) {
        Button(connection.connected ? s.mcpDisconnect : s.mcpConnect) {
          Task { await store.setMcpConnection(of: connection.id, connected: !connection.connected) }
        }
        .disabled(store.changingMcpApps.contains(connection.id))
        .accessibilityLabel(
          connection.connected ? s.mcpDisconnectLabel(app: connection.name) : s.mcpConnectLabel(app: connection.name))
      }
    }
    if let error = store.mcpErrors[connection.id] { Notice(text: error) }
  }
}

/// What to give an app that hiramake can't add itself to.
private struct OtherApps: View {
  @Environment(Preferences.self) private var preferences
  let command: String
  @State private var copies = 0
  @State private var isCopied = false

  var body: some View {
    let s = preferences.language.strings.settings
    SettingRow(s.mcpOtherApps, s.mcpOtherAppsDescription) {
      Button(isCopied ? s.mcpCopied : s.mcpCopyCommand) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(command, forType: .string)
        isCopied = true
        copies += 1
      }
    }
    .task(id: copies) {
      guard isCopied, (try? await Task.sleep(for: .seconds(2))) != nil else { return }
      isCopied = false
    }
  }
}
