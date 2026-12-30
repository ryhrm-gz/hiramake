import HiramakeCore
import SwiftUI

@main
struct HiramakeApp: App {
  @UIApplicationDelegateAdaptor private var delegate: AppDelegate
  @Environment(\.scenePhase) private var scenePhase

  var body: some Scene {
    WindowGroup {
      RootView()
        .environment(delegate.model)
        .environment(delegate.model.preferences)
        .environment(\.locale, delegate.model.preferences.language.locale)
        .tint(Flexoki.tx)
        .onAppear { delegate.model.appeared() }
        .onOpenURL { delegate.model.openLink($0) }
    }
    .onChange(of: scenePhase) {
      switch scenePhase {
      case .active: delegate.model.cameToFront()
      case .background: delegate.model.wentAway()
      default: break
      }
    }
  }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
  /// Before the app has finished launching, or a notification that launched it is not reported.
  let model = AppModel()

  func application(
    _ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
  ) {
    model.notices.received(pushToken: deviceToken)
  }
}
