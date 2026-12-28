import AppKit
import HiramakeCore
import Observation
import UserNotifications

/// The system's notifications. A thread or a pull request has one at a time: the last of what happened in it.
@MainActor
@Observable
final class UserNotifications: NSObject {
  /// The user has turned them off for this app in the system's settings.
  private(set) var areDenied = false
  @ObservationIgnored private let center = UNUserNotificationCenter.current()
  @ObservationIgnored private let onOpen: (NoticeSubject) -> Void

  /// Create it before the app has finished launching, or a notification that launched it is not reported.
  init(onOpen: @escaping (NoticeSubject) -> Void) {
    self.onOpen = onOpen
    super.init()
    center.delegate = self
  }

  /// The system asks the user only the first time.
  func askPermission() {
    Task {
      do {
        _ = try await center.requestAuthorization(options: [.alert, .sound])
      } catch {
        FileHandle.standardError.write(Data("Notifications: \(error.localizedDescription)\n".utf8))
      }
      await readPermission()
    }
  }

  func readPermission() async {
    areDenied = await center.notificationSettings().authorizationStatus == .denied
  }

  func openSystemSettings() {
    let pane = "x-apple.systempreferences:com.apple.Notifications-Settings.extension"
    guard let url = URL(string: "\(pane)?id=\(Bundle.main.bundleIdentifier ?? "")") else { return }
    NSWorkspace.shared.open(url)
  }

  func show(_ notice: UserNotice, sound: NoticeSound, in language: AppLanguage) {
    let content = UNMutableNotificationContent()
    content.title = notice.title
    content.subtitle = "\(notice.kind.label(in: language)) · \(notice.place)"
    content.body = notice.text
    content.sound =
      switch sound {
      case .none: nil
      case .standard: .default
      case .file(let name): UNNotificationSound(named: UNNotificationSoundName(name))
      }
    content.threadIdentifier = notice.subject.identifier
    let id = Self.identifier(notice.subject, isRequest: notice.kind.isRequest)
    // One that only takes the place of another would come without a banner or a sound.
    center.removeDeliveredNotifications(withIdentifiers: [
      id, Self.identifier(notice.subject, isRequest: !notice.kind.isRequest),
    ])
    center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
  }

  /// Takes back the requests that were answered, or that went with their turn; also those of an earlier run.
  func withdrawRequests(except waiting: [NamedThread]) {
    let kept = Set(waiting.map { Self.identifier(.thread($0.id), isRequest: true) })
    Task {
      let shown = await center.deliveredNotifications().map(\.request.identifier)
      center.removeDeliveredNotifications(
        withIdentifiers: shown.filter { $0.hasPrefix(Self.requestPrefix) && !kept.contains($0) })
    }
  }

  private static let requestPrefix = "request:"

  private static func identifier(_ subject: NoticeSubject, isRequest: Bool) -> String {
    (isRequest ? requestPrefix : "end:") + subject.identifier
  }
}

extension UserNotifications: UNUserNotificationCenterDelegate {
  /// It is shown also while the app is in front: then only its settings are.
  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler([.banner, .list, .sound])
  }

  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    if let subject = NoticeSubject(identifier: response.notification.request.content.threadIdentifier) {
      Task { @MainActor in onOpen(subject) }
    }
    completionHandler()
  }
}
