import HiramakeCore
import Observation
import UIKit
import UserNotifications

/// The phone's notifications. While the app is in front the Mac tells it itself (`NotificationFeed`), and else over
/// Apple's push service, for which the Mac gets this phone's address. A thread or a pull request has one at a time.
@Observable
final class Notices: NSObject, NotificationDisplay {
  /// The user has turned them off for this app in the phone's settings.
  private(set) var areDenied = false
  @ObservationIgnored var onOpen: (NoticeSubject) -> Void = { _ in }
  /// Whether the user has it before them, and so sees for themselves what happens in it.
  @ObservationIgnored var isShown: (NoticeSubject) -> Bool = { _ in false }
  @ObservationIgnored private let preferences: Preferences
  @ObservationIgnored private let center = UNUserNotificationCenter.current()
  @ObservationIgnored private var client: ServerClient?
  @ObservationIgnored private var pushToken: Data?
  @ObservationIgnored private var telling: Task<Void, Never>?
  @ObservationIgnored private var told: PushAddress?

  init(preferences: Preferences) {
    self.preferences = preferences
    super.init()
    center.delegate = self
  }

  func connect(to client: ServerClient?) {
    self.client = client
    told = nil
    tellAddress()
  }

  /// The system asks the user only the first time.
  func askPermission() async {
    _ = try? await center.requestAuthorization(options: [.alert, .sound])
    await readPermission()
    UIApplication.shared.registerForRemoteNotifications()
  }

  func readPermission() async {
    areDenied = await center.notificationSettings().authorizationStatus == .denied
    tellAddress()
  }

  func received(pushToken: Data) {
    self.pushToken = pushToken
    tellAddress()
  }

  /// Tells the Mac where to push to, and what the user wants to hear of. It is told again after a change of either.
  func tellAddress() {
    guard let client, let pushToken, let topic = Bundle.main.bundleIdentifier else { return }
    let kinds = areDenied ? [] : NoticeKind.allCases.filter { preferences[$0].isOn }
    let isSandbox = Bundle.main.object(forInfoDictionaryKey: "APSEnvironment") as? String != "production"
    let address = PushAddress(token: pushToken, topic: topic, sandbox: isSandbox, kinds: kinds)
    guard address != told else { return }
    telling?.cancel()
    telling = Task {
      // The user may be going through the switches.
      try? await Task.sleep(for: .milliseconds(500))
      guard !Task.isCancelled else { return }
      if (try? await client.setPushAddress(address)) != nil { told = address }
    }
  }

  var isWatched: Bool { false }

  func show(_ notice: UserNotice, sound: NoticeSound) {
    guard !isShown(notice.subject) else { return }
    let content = UNMutableNotificationContent()
    content.title = notice.title
    content.subtitle = "\(notice.kind.label(in: preferences.language)) · \(notice.place)"
    content.body = notice.text
    content.sound = .default
    content.threadIdentifier = notice.subject.identifier
    let id = Self.identifier(notice.subject, isRequest: notice.kind.isRequest)
    // One that only takes the place of another would come without a banner or a sound.
    center.removeDeliveredNotifications(withIdentifiers: [
      id, Self.identifier(notice.subject, isRequest: !notice.kind.isRequest),
    ])
    center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
  }

  /// Takes back the requests that were answered, or that went with their turn.
  func showWaiting(_ threads: [NamedThread]) {
    let kept = Set(threads.map { Self.identifier(.thread($0.id), isRequest: true) })
    withdraw { $0.request.identifier.hasPrefix(Self.requestPrefix) && !kept.contains($0.request.identifier) }
  }

  /// The user has it before them now.
  func opened(_ subject: NoticeSubject) {
    withdraw { $0.request.content.threadIdentifier == subject.identifier }
  }

  func withdrawAll() { center.removeAllDeliveredNotifications() }

  private func withdraw(_ isOver: @escaping (UNNotification) -> Bool) {
    Task {
      let over = await center.deliveredNotifications().filter(isOver).map(\.request.identifier)
      if !over.isEmpty { center.removeDeliveredNotifications(withIdentifiers: over) }
    }
  }

  private static let requestPrefix = "request:"

  private static func identifier(_ subject: NoticeSubject, isRequest: Bool) -> String {
    (isRequest ? requestPrefix : "end:") + subject.identifier
  }
}

extension Notices: UNUserNotificationCenterDelegate {
  /// One that was pushed is told by the Mac itself while the app is in front.
  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler(notification.request.trigger is UNPushNotificationTrigger ? [] : [.banner, .list, .sound])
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
