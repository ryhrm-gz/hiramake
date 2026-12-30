import HiramakeCore
import UIKit

/// What is asked or told over whatever is on screen, also over a sheet.
enum Dialogs {
  /// What it asks, an empty line, and the details, as the page has it for `confirm()`.
  static func confirm(_ message: String, in language: AppLanguage) async -> Bool {
    let parts = message.split(separator: "\n\n", maxSplits: 1).map(String.init)
    return await confirm(parts.first ?? "", parts.dropFirst().first, in: language)
  }

  static func confirm(
    _ title: String, _ details: String?, action: String? = nil, isDestructive: Bool = false, in language: AppLanguage
  ) async -> Bool {
    let s = language.strings.common
    return await show(title, details) { alert, answer in
      alert.addAction(UIAlertAction(title: s.cancel, style: .cancel) { _ in answer(false) })
      alert.addAction(UIAlertAction(title: action ?? s.ok, style: isDestructive ? .destructive : .default) { _ in answer(true) })
    } ?? false
  }

  static func tell(_ title: String, in language: AppLanguage) async {
    let _: Void? = await show(title, nil) { alert, answer in
      alert.addAction(UIAlertAction(title: language.strings.common.ok, style: .default) { _ in answer(()) })
    }
  }

  /// Nil if there is nothing on screen to show it over.
  private static func show<Answer: Sendable>(
    _ title: String, _ details: String?, _ fill: (UIAlertController, @escaping (Answer) -> Void) -> Void
  ) async -> Answer? {
    guard var top = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first?
      .rootViewController
    else { return nil }
    while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
    return await withCheckedContinuation { continuation in
      let alert = UIAlertController(title: title, message: details, preferredStyle: .alert)
      fill(alert) { continuation.resume(returning: $0) }
      top.present(alert, animated: true)
    }
  }
}
