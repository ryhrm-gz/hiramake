import HiramakeCore
import SwiftUI

/// What is in the toolbar between the sidebar and the buttons at its end: the tabs of each pane that begins at the
/// page's top, right above it, and after the last of them what git can do in the worktree. The lines between the panes
/// are the page's, which goes on under the toolbar.
struct ToolbarView: View {
  let frame: WindowFrame
  let preferences: Preferences
  let room: ToolbarRoom
  let runMenu: ListMenu
  let drag: TabDrag
  let space: HostSpace
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    GeometryReader { bar in
      let spans = spans(inBarOf: bar.size.width)
      ZStack(alignment: .leading) {
        if spans.isEmpty {
          // Without a repository there are no tabs. The window can be dragged by their place, which the toolbar's view
          // keeps from the system.
          Color.clear.contentShape(.rect).gesture(WindowDragGesture())
        }
        ForEach(spans, id: \.pane.id) { span in
          HStack(spacing: 8) {
            PaneTabs(frame: frame, shortcuts: preferences.shortcuts, pane: span.pane, drag: drag)
            if span.isLast, let git = frame.gitButton {
              GitButtonView(state: git, isShort: span.width < 420) { frame.perform(.pickGitOperation($0)) }
                .transition(reduceMotion ? .opacity : .gitButton)
            }
          }
          // The tabs make way as it comes, and it grows and shrinks with its label.
          .animation(
            reduceMotion ? .easeOut(duration: 0.2) : .bouncy(duration: 0.45, extraBounce: 0.1), value: frame.gitButton
          )
          .frame(width: span.width)
          .offset(x: span.minX)
        }
      }
    }
    .frame(height: 36)
    .overlay(alignment: .trailing) { RunMenuPlace(frame: frame, menu: runMenu, language: preferences.language) }
    .environment(space)
    .environment(preferences)
  }

  /// A pane's part of the bar.
  private struct Span {
    let pane: WindowFrame.Pane
    let minX: CGFloat
    let width: CGFloat
    let isLast: Bool
  }

  /// The parts of the bar above the panes at the page's top, from the left. The first begins with the bar and the last
  /// ends with it, as the sidebar and the buttons are the system's to lay out; between two panes there is a gap.
  private func spans(inBarOf barWidth: CGFloat) -> [Span] {
    let gap = 8.0
    // Where the bar begins in the page, which is as wide as the window.
    let barMinX = room.windowWidth - room.trailing - barWidth
    let tops = frame.panes.filter(\.state.top)
      .map { (pane: $0, place: frame.panePlaces[$0.id]?.frame) }
      .sorted { ($0.place?.minX ?? 0) < ($1.place?.minX ?? 0) }
    return tops.enumerated().map { index, top in
      let isFirst = index == 0
      let isLast = index == tops.count - 1
      let minX = isFirst ? 0 : max((top.place?.minX ?? 0) - barMinX + gap, 0)
      let maxX = isLast ? barWidth : min((top.place?.maxX ?? 0) - barMinX - gap, barWidth)
      return Span(pane: top.pane, minX: minX, width: max(maxX - minX, 0), isLast: isLast)
    }
  }
}

/// Where the menu of the run commands opens: at their button, which is the system's and comes right after this view.
private struct RunMenuPlace: View {
  let frame: WindowFrame
  let menu: ListMenu
  let language: AppLanguage
  private static let size = 36.0
  private static let gap = 4.0

  var body: some View {
    Color.clear
      .frame(width: Self.size, height: Self.size)
      .opens(menu, frame.runActions(in: language))
      .offset(x: Self.size + Self.gap)
      .allowsHitTesting(false)
      .accessibilityHidden(true)
  }
}

extension WindowFrame {
  /// To start each of the run commands, or to stop it if it runs.
  func runActions(in language: AppLanguage) -> [[MenuAction]] {
    let runs = toolbarButtons?.runs ?? []
    let runningNote = language.strings.common.running
    return [
      runs.map { run in
        MenuAction(run.name, note: run.running ? runningNote : nil) {
          self.perform(.toggleRun(id: run.runId))
        }
      }
    ]
  }
}
