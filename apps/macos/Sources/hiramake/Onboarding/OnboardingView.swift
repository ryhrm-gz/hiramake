import HiramakeCore
import SwiftUI

/// What the steps leave to the window.
struct OnboardingActions {
  let askForNotifications: () -> Void
  let createRepository: () -> Void
  let addRepository: () -> Void
  let open: () -> Void
}

/// The first settings beside a strip of paper. Each one that is made folds the strip once, and with the last it is the
/// "h" of the app's icon.
struct OnboardingView: View {
  let actions: OnboardingActions
  @Environment(Onboarding.self) private var onboarding
  @Environment(PaperStage.self) private var stage

  var body: some View {
    ZStack(alignment: .topLeading) {
      OnboardingSteps(actions: actions)
        .padding(.leading, 280)
      PaperTile()
      if stage.isDone { DoneStep(open: actions.open) }
    }
    .frame(width: PaperStage.size.width, height: PaperStage.size.height)
    .background(Flexoki.bg)
    .foregroundStyle(Flexoki.tx)
    .ignoresSafeArea()
    .onAppear { stage.enter() }
    .onChange(of: onboarding.step) { _, step in
      stage.fold()
      if step == .done { stage.finish() }
    }
  }
}

/// The dark ground of the strip, in both themes, as the icon's.
private struct PaperTile: View {
  @Environment(PaperStage.self) private var stage

  var body: some View {
    LinearGradient(colors: [Color(hex: 0x262523), Color(hex: 0x161514)], startPoint: .top, endPoint: .bottom)
      .overlay {
        PaperStripView(
          center: stage.center, scale: stage.scale, folds: stage.folds, press: stage.press, rise: stage.rise,
          glint: stage.glint
        )
        .opacity(stage.isEmpty ? 0 : 1)
      }
      .clipShape(TileShape(openness: stage.openness))
      // It is as large as the window, also where it is clipped, and would take the clicks on the steps.
      .allowsHitTesting(false)
      .accessibilityHidden(true)
  }
}

/// At the window's left edge, or all of it.
private struct TileShape: Shape {
  var openness: Double

  var animatableData: Double {
    get { openness }
    set { openness = newValue }
  }

  func path(in rect: CGRect) -> Path {
    let margin = 8 * (1 - openness)
    let width = 272 + (rect.width - 272) * openness
    let tile = CGRect(x: margin, y: margin, width: width, height: rect.height - 2 * margin)
    return Path(roundedRect: tile, cornerRadius: 11 * (1 - openness))
  }
}

private struct DoneStep: View {
  @Environment(Preferences.self) private var preferences
  let open: () -> Void
  @State private var isThere = false

  var body: some View {
    let s = preferences.language.strings.onboarding
    VStack(spacing: 6) {
      Text(s.readyTitle).font(.system(size: 22, weight: .semibold)).foregroundStyle(Color(hex: 0xfffcf0))
      Text(s.readyDescription).foregroundStyle(Flexoki.tx2)
      Button(s.openApp, action: open)
        .buttonStyle(TextButtonStyle(tone: .primary))
        .keyboardShortcut(.defaultAction)
        .padding(.top, 14)
    }
    .padding(.bottom, 36)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
    .environment(\.colorScheme, .dark)
    .opacity(isThere ? 1 : 0)
    .offset(y: isThere || PaperStage.isStill ? 0 : 10)
    .onAppear { withAnimation(.unfolding(0.42)) { isThere = true } }
  }
}

extension Color {
  /// One of the icon's, which are the same in both themes.
  fileprivate init(hex: Int) {
    self.init(
      .sRGB, red: Double(hex >> 16 & 0xff) / 255, green: Double(hex >> 8 & 0xff) / 255, blue: Double(hex & 0xff) / 255)
  }
}
