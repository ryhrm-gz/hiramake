import HiramakeCore
import SwiftUI

/// What the phone is paired with, and before that how to pair it.
struct RootView: View {
  @Environment(AppModel.self) private var app

  var body: some View {
    ZStack {
      Flexoki.side.ignoresSafeArea()
      switch app.phase {
      case .pairing: PairingView()
      case .unpaired: UnpairedView()
      case .connecting, .unreachable, .open:
        // The page is there from the start, or the web view would not go on with it.
        MainView()
        if app.phase != .open { ConnectingView().transition(.opacity) }
      }
    }
    .foregroundStyle(Flexoki.tx)
    .animation(.easeOut(duration: 0.2), value: app.phase)
  }
}

/// The home screen, with the worktree that comes over it from the right. The worktree is never taken away, as the page in
/// it goes on.
private struct MainView: View {
  @Environment(AppModel.self) private var app
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var dragged = 0.0

  var body: some View {
    GeometryReader { screen in
      let width = screen.size.width + screen.safeAreaInsets.leading + screen.safeAreaInsets.trailing
      let isOpen = app.isWorkspaceOpen
      ZStack {
        HomeView()
          .offset(x: isOpen ? (dragged - width) * 0.25 : 0)
          .accessibilityHidden(isOpen)
          .allowsHitTesting(!isOpen)
          // The keyboard is the worktree's.
          .ignoresSafeArea(.keyboard, edges: isOpen ? .bottom : [])
        WorkspaceView()
          .overlay(alignment: .leading) { BackEdge(dragged: $dragged, width: width) }
          .background { Flexoki.bg.ignoresSafeArea().shadow(color: .black.opacity(isOpen ? 0.12 : 0), radius: 10) }
          .offset(x: isOpen ? dragged : width + 20)
          .accessibilityHidden(!isOpen)
      }
      .animation(reduceMotion ? nil : .smooth(duration: 0.32), value: isOpen)
    }
    .modifier(ProjectSheet())
  }
}

/// The left edge, from which a drag goes back, as anywhere on the phone.
private struct BackEdge: View {
  @Environment(AppModel.self) private var app
  @Binding var dragged: Double
  let width: Double

  var body: some View {
    Color.clear
      .frame(width: 18)
      .contentShape(.rect)
      .gesture(
        DragGesture(minimumDistance: 8, coordinateSpace: .global)
          .onChanged { dragged = max(0, $0.translation.width) }
          .onEnded { drag in
            let goesBack = drag.predictedEndTranslation.width > width / 2
            withAnimation(.smooth(duration: 0.28)) {
              if goesBack { app.isWorkspaceOpen = false }
              dragged = 0
            }
          }
      )
      .accessibilityHidden(true)
      .onChange(of: app.isWorkspaceOpen) { if !app.isWorkspaceOpen { UIApplication.shared.endEditing() } }
  }
}

extension UIApplication {
  /// Puts the keyboard away, whatever it is for.
  func endEditing() { sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil) }
}
