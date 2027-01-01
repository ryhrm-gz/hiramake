import SwiftUI

/// A title or a branch, cut off where there is no room. While a model makes a name for what it stands for, a slit as in
/// our icons goes through the text there is until then, and the last one leaves the name behind it. It is the page's own
/// (`NameText.ts`, and its colors, widths and times in `global.css`): change both together, and `Slit`.
struct NameText: View {
  let text: String
  let isNaming: Bool
  /// What it is drawn in here, which only the last slit has to be told.
  let color: Color
  /// Those of a text that only stands in for the name, and of what the slit has just passed.
  var standIn = Flexoki.tx2
  var lit = Flexoki.tx
  /// Whether another text would be the name that was being made. It may come a moment after `isNaming` is over.
  @State private var isExpecting = false
  /// What the name takes the place of, while it does.
  @State private var leaving: String?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    let slit = slit
    ZStack(alignment: .leading) {
      if let leaving { line(leaving).hidden() }
      line(text).opacity(slit == nil ? 1 : 0).animation(nil, value: slit == nil)
    }
    .overlay { if let slit { slit.transition(.identity) } }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(text)
    .accessibilityAddTraits(.isStaticText)
    .onChange(of: text) { previous, _ in
      leaving = isExpecting && !reduceMotion ? previous : nil
      isExpecting = isNaming
    }
    .onChange(of: isNaming, initial: true) { if isNaming { isExpecting = true } }
    .task(id: isNaming) {
      guard !isNaming, isExpecting, (try? await Task.sleep(for: .seconds(2))) != nil else { return }
      isExpecting = false
    }
    .task(id: leaving.map { [$0, text] }) {
      guard leaving != nil, (try? await Task.sleep(for: .seconds(Slit.reveal))) != nil else { return }
      // A title in the middle of its tab moves there, now that only its own width counts.
      withAnimation(.smooth(duration: 0.25)) { leaving = nil }
    }
  }

  private var slit: Slit? {
    if let leaving {
      Slit(panes: [pane(.ahead, leaving, standIn), pane(.behind, text, color)], isLooping: false)
    } else if isNaming && !reduceMotion {
      Slit(panes: [pane(.both, text, standIn), pane(.trail, text, lit)], isLooping: true)
    } else {
      nil
    }
  }

  private func pane(_ side: Slit.Side, _ text: String, _ color: Color) -> Slit.Pane {
    Slit.Pane(side) { line(text).foregroundStyle(color) }
  }

  private func line(_ text: String) -> some View { Text(text).lineLimit(1).truncationMode(.tail) }
}
