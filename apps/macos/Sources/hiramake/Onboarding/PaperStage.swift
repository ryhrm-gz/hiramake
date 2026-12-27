import AppKit
import Observation
import SwiftUI

/// Where the strip of the onboarding is, and what moves it: up into the window, a fold for each step, and once it is
/// the "h", its ground grows over the window.
@MainActor
@Observable
final class PaperStage {
  static let size = CGSize(width: 660, height: 420)

  private(set) var rise = 0.0
  private(set) var folds = 0.0
  private(set) var press = 0.0
  private(set) var glint = 0.0
  /// From the tile beside the steps, at 0, to all of the window, at 1.
  private(set) var openness = 0.0
  /// The "h" is all there is, and the user can go on.
  private(set) var isDone = false
  /// The "h" has left for the menu bar.
  private(set) var isEmpty = false

  /// The strip's middle, in the window with y down.
  var center: CGPoint { CGPoint(x: 157 + 173 * openness, y: 216 - 64 * openness) }
  /// Of the icon's own size.
  var scale: Double { 0.3 - 0.05 * openness }

  /// One movement after the other, however fast the user goes on.
  @ObservationIgnored private var last: Task<Void, Never>?

  func enter() {
    Task {
      await pause(0.15)
      await move(.unfolding(1.1)) { rise = 1 }
    }
  }

  func fold() {
    then { stage in
      // The fold has its own pace (`Crease.bend`).
      await stage.move(.linear(duration: 1.15)) { stage.folds += 1 }
    }
  }

  /// After the last fold.
  func finish() {
    then { stage in
      withAnimation(Self.isStill ? nil : .linear(duration: 0.8)) { stage.glint = 1 }
      await stage.move(.timingCurve(0.65, 0, 0.35, 1, duration: 0.8)) { stage.press = 1 }
      await stage.move(.timingCurve(0.65, 0, 0.35, 1, duration: 0.76)) { stage.openness = 1 }
      stage.isDone = true
    }
  }

  func empty() { isEmpty = true }

  private func then(_ movement: @escaping @MainActor (PaperStage) async -> Void) {
    let before = last
    last = Task {
      await before?.value
      await movement(self)
    }
  }

  /// Answers when the change is all there.
  private func move(_ animation: Animation, _ change: () -> Void) async {
    if Self.isStill { return change() }
    await withCheckedContinuation { done in
      withAnimation(animation, change) { done.resume() }
    }
  }

  private func pause(_ seconds: Double) async {
    if !Self.isStill { try? await Task.sleep(for: .seconds(seconds)) }
  }

  static var isStill: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
}

extension Animation {
  /// Fast at first, with a long end, as paper that comes to rest.
  static func unfolding(_ duration: Double) -> Animation { .timingCurve(0.22, 1, 0.36, 1, duration: duration) }
}
