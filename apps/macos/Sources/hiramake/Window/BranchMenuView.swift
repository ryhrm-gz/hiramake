import HiramakeCore
import SwiftUI

/// How many lines are uncommitted in the shown worktree and the next thing git can do in it. Opens a menu of what to do
/// with the worktree.
struct BranchMenuView: View {
  let state: BranchMenuState
  /// Only the lines, where there is no room for what is next too.
  let isShort: Bool
  let onPick: (String) -> Void

  var body: some View {
    Menu {
      Section { ForEach(state.git) { BranchMenuButton(item: $0, onPick: onPick) } }
      Section { ForEach(state.others) { BranchMenuButton(item: $0, onPick: onPick) } }
    } label: {
      HStack(spacing: 6) {
        UncommittedLines(lines: state.lines)
        if let running = state.running {
          StatusDot(color: Flexoki.bl, isPulsing: true)
          if !isShort { Text(running).foregroundStyle(.secondary) }
        } else if !isShort {
          ForEach(state.counts, id: \.self) { Text($0).foregroundStyle(.secondary) }
          if let next = state.next { NextMark(next: next) }
        }
        Image(systemName: "chevron.down")
          .font(.system(size: 9, weight: .semibold))
          .foregroundStyle(.secondary)
          .accessibilityHidden(true)
      }
      .font(.system(size: 12))
      .monospacedDigit()
      .lineLimit(1)
      .padding(.horizontal, 12)
      .frame(height: 36)
      .contentShape(.capsule)
    }
    .menuStyle(.button)
    .buttonStyle(.plain)
    .menuIndicator(.hidden)
    .fixedSize()
    .glassEffect(.regular.interactive(), in: .capsule)
    .accessibilityLabel("ワークツリーの操作")
    .help("ワークツリーの操作")
  }
}

private struct UncommittedLines: View {
  let lines: BranchMenuState.Lines?

  var body: some View {
    if let lines {
      if lines.files == 0 {
        Text("変更なし").foregroundStyle(.secondary)
      } else {
        // A zero is faint.
        Text("+\(lines.additions)").foregroundStyle(lines.additions > 0 ? Flexoki.gr : .secondary)
        Text("−\(lines.deletions)").foregroundStyle(lines.deletions > 0 ? Flexoki.re : .secondary)
      }
    } else {
      Image(systemName: "arrow.triangle.branch").foregroundStyle(.secondary)
    }
  }
}

private struct NextMark: View {
  let next: BranchMenuState.Next

  var body: some View {
    HStack(spacing: 3) {
      Image(systemName: branchMenuSymbol(next.value)).font(.system(size: 9, weight: .medium))
      Text(next.label).font(.system(size: 11))
    }
    .padding(.horizontal, 7)
    .frame(height: 18)
    .foregroundStyle(next.conflict ? Flexoki.yeTx : Flexoki.grTx)
    .background(next.conflict ? Flexoki.yeBg2 : Flexoki.grBg2, in: .capsule)
  }
}

private struct BranchMenuButton: View {
  let item: BranchMenuState.Item
  let onPick: (String) -> Void

  var body: some View {
    Button {
      onPick(item.value)
    } label: {
      Label(item.label, systemImage: branchMenuSymbol(item.value))
    }
    .badge(item.note.map { Text($0) })
    .disabled(item.disabled)
  }
}

/// The icon of an item, by the value that the page has for it (`BranchMenu.ts`).
private func branchMenuSymbol(_ value: String) -> String {
  switch value {
  case "commit": "smallcircle.filled.circle"
  case "commitAndPush": "icloud.and.arrow.up"
  case "push": "arrow.up"
  case "createPullRequest": "arrow.triangle.pull"
  case "mergeFromBase": "arrow.down"
  case "mergeIntoBase": "arrow.triangle.merge"
  case "resolveConflicts": "wand.and.sparkles"
  case "run-setup": "play"
  case "changes": "plus.forwardslash.minus"
  case "editor": "chevron.left.forwardslash.chevron.right"
  case "terminal": "terminal"
  case "copy-path": "document.on.document"
  default: "circle"
  }
}
