import HiramakeCore
import SwiftUI

/// The projects and their worktrees, of which the page shows the picked one. It looks as the page does, in the colors
/// and sizes of its theme, and not as the system's own lists.
struct SidebarView: View {
  let frame: WindowFrame
  let onOpenSettings: () -> Void

  var body: some View {
    let state = frame.sidebar
    VStack(spacing: 0) {
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          ProjectsHeading()
          if let state, !state.projects.isEmpty {
            VStack(spacing: 12) {
              ForEach(state.projects) { ProjectGroup(frame: frame, state: state, project: $0) }
            }
          } else {
            NoProjects(isConnected: state?.connected ?? false)
          }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
      }
      .scrollBounceBehavior(.basedOnSize)
      SidebarFooter(frame: frame, state: state, onOpenSettings: onOpenSettings)
    }
    .foregroundStyle(Flexoki.tx)
    .background { Flexoki.side.ignoresSafeArea() }
    .overlay(alignment: .trailing) { Rectangle().fill(Flexoki.ui).frame(width: 1).ignoresSafeArea() }
  }
}

private struct ProjectsHeading: View {
  var body: some View {
    Text("プロジェクト")
      .font(.system(size: 12))
      .foregroundStyle(Flexoki.tx2)
      .accessibilityAddTraits(.isHeader)
      .padding(.horizontal, 10)
      .frame(height: 32)
  }
}

/// Stays below the projects while they scroll: the settings, and at the other end the button that adds a project.
private struct SidebarFooter: View {
  let frame: WindowFrame
  let state: SidebarState?
  let onOpenSettings: () -> Void

  var body: some View {
    let isAdding = state?.addingProject ?? false
    HStack {
      SidebarIconButton(label: "設定", icon: .settings, isRound: true, action: onOpenSettings).help("設定")
      Spacer()
      SidebarIconButton(label: "プロジェクトを追加", icon: .folderPlus, isRound: true) { frame.perform(.addProject) }
        .help(isAdding ? "プロジェクトを追加中…" : "プロジェクトを追加")
        .disabled(isAdding || state?.connected != true)
    }
    // The icons are in line with those of the rows.
    .padding(.horizontal, 12)
    .padding(.vertical, 8)
  }
}

private struct NoProjects: View {
  let isConnected: Bool

  var body: some View {
    Text(isConnected ? "プロジェクトがまだありません。Git リポジトリのフォルダを選択して追加してください。" : "サーバー接続を待機中…")
      .font(.system(size: 12))
      .foregroundStyle(Flexoki.tx2)
      .padding(.vertical, 4)
      .padding(.horizontal, 10)
  }
}

/// The project's row, and under it, unless it is collapsed, those of its worktrees.
private struct ProjectGroup: View {
  let frame: WindowFrame
  let state: SidebarState
  let project: SidebarState.Project
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    VStack(spacing: 1) {
      ProjectRow(frame: frame, state: state.row(of: project)).equatable()
      if !project.collapsed {
        VStack(spacing: 1) {
          ForEach(project.worktrees) {
            WorktreeRow(frame: frame, state: state.row(of: $0, git: frame.git[$0.path])).equatable()
          }
        }
        .transition(.opacity)
      }
    }
    .clipped()
    .animation(reduceMotion ? nil : .timingCurve(0.22, 1, 0.36, 1, duration: 0.25), value: project.collapsed)
  }
}

/// A folder that turns into a chevron while the pointer is on the row, the project's name, and what can be done with it.
private struct ProjectRow: View, @MainActor Equatable {
  let frame: WindowFrame
  let state: ProjectRowState
  @State private var isHovered = false

  static func == (a: Self, b: Self) -> Bool { a.frame === b.frame && a.state == b.state }

  var body: some View {
    SidebarRow(isHovered: isHovered, action: toggle) {
      SidebarIcon(icon: isHovered ? .chevronRight : .folder)
        .rotationEffect(.degrees(isHovered && !project.collapsed ? 90 : 0))
      Text(project.name).truncationMode(.tail).layoutPriority(1)
      if let disambiguator = project.disambiguator {
        Text(disambiguator).font(.system(size: 11)).foregroundStyle(Flexoki.tx2)
      }
      Spacer(minLength: 0)
      if project.collapsed && project.approvalCount > 0 && !showsActions {
        ApprovalsText(count: project.approvalCount)
          .fontWeight(.medium)
          .padding(.horizontal, 7)
          .padding(.vertical, 2)
          .background(Flexoki.yeBg2, in: .capsule)
      }
      // Room for the buttons, which are not part of the row's own.
      if showsActions { Color.clear.frame(width: 48, height: 1) }
    }
    .accessibilityValue(project.collapsed ? "閉じています" : "開いています")
    .overlay(alignment: .trailing) {
      HStack(spacing: 0) {
        SidebarIconButton(label: "プロジェクト \(project.name) を削除", icon: .trash, size: 14, action: remove)
          .help("プロジェクトを削除")
          .disabled(!state.canRemove)
        SidebarIconButton(
          label: "\(project.name) に新しい Worktree を作成", icon: .plus, size: 18, isPulsing: project.creating,
          action: createWorktree
        )
        .help(project.creating ? "Worktree を作成中…" : "新しい Worktree")
        .disabled(!state.canCreate)
      }
      .padding(.trailing, 4)
      .opacity(showsActions ? 1 : 0)
    }
    .onHover { isHovered = $0 }
    .help(project.cwd)
    .contextMenu {
      Group {
        Button("新しい Worktree", icon: .plus, action: createWorktree).disabled(!state.canCreate)
        Divider()
        Button("プロジェクトを削除…", icon: .trash, role: .destructive, action: remove).disabled(!state.canRemove)
      }
      .labelStyle(.titleAndIcon)
    }
  }

  private var project: SidebarState.Project { state.project }
  private var showsActions: Bool { isHovered || project.creating }

  private func toggle() { frame.perform(.toggleProject(cwd: project.cwd, open: project.collapsed)) }
  private func createWorktree() { frame.perform(.createWorktree(projectCwd: project.cwd)) }
  private func remove() { frame.perform(.removeProject(cwd: project.cwd)) }
}

private struct WorktreeRow: View, @MainActor Equatable {
  let frame: WindowFrame
  let state: WorktreeRowState
  @State private var isHovered = false

  static func == (a: Self, b: Self) -> Bool { a.frame === b.frame && a.state == b.state }

  var body: some View {
    SidebarRow(isActive: state.isActive, isHovered: isHovered, action: select) {
      WorktreeMark(worktree: worktree).frame(width: 16, height: 16)
      HStack(spacing: 6) {
        Text(worktree.label).truncationMode(.tail).foregroundStyle(worktree.unnamed ? Flexoki.tx2 : Flexoki.tx)
        if state.git?.isPrimary == true {
          PageIcon.star.image(size: 12)
            .foregroundStyle(Flexoki.tx2)
            .accessibilityLabel("プライマリブランチ")
            .help("プライマリブランチ")
        }
      }
      Spacer(minLength: 0)
      // It makes way for the button, but keeps its room, so the name stays as it is.
      WorktreeNote(worktree: worktree, git: state.git).opacity(isHovered && state.canRemove ? 0 : 1)
    }
    .accessibilityAddTraits(state.isActive ? .isSelected : [])
    .overlay(alignment: .trailing) {
      if !worktree.isRoot {
        SidebarIconButton(label: "Worktree \(worktree.label) を削除", icon: .trash, size: 14, action: remove)
          .help("Worktree を削除")
          .disabled(!state.canRemove)
          .padding(.trailing, 4)
          .opacity(isHovered && state.canRemove ? 1 : 0)
      }
    }
    .onHover { isHovered = $0 }
    .help(worktree.path)
    .contextMenu {
      Group {
        Button("エディターで開く", icon: .code) {
          frame.perform(.openInEditor(path: worktree.path))
        }
        .disabled(!state.isConnected)
        Button("ターミナルで開く", icon: .terminal) { frame.perform(.openInTerminal(path: worktree.path)) }
          .disabled(!state.isConnected)
        Button("パスをコピー", icon: .copy) { frame.perform(.copyPath(worktree.path)) }
        if worktree.hasSetup {
          Divider()
          Button("セットアップを実行", icon: .play) { frame.perform(.runSetup(path: worktree.path)) }
            .disabled(!state.isConnected || worktree.setupStatus == .running)
        }
        if !worktree.isRoot {
          Divider()
          Button("Worktree を削除…", icon: .trash, role: .destructive, action: remove).disabled(!state.canRemove)
        }
      }
      .labelStyle(.titleAndIcon)
    }
  }

  private var worktree: SidebarState.Worktree { state.worktree }

  private func select() { frame.perform(.selectWorktree(path: worktree.path)) }
  private func remove() { frame.perform(.removeWorktree(path: worktree.path)) }
}

/// A dot while the worktree waits for an approval, is at work or could not be set up. Its place is kept without one, so
/// that the names line up with the project's.
private struct WorktreeMark: View {
  let worktree: SidebarState.Worktree

  var body: some View {
    if worktree.approvalCount > 0 {
      StatusDot(color: Flexoki.ye)
    } else if worktree.runningCount > 0 || worktree.setupStatus == .running {
      StatusDot(color: Flexoki.bl, isPulsing: true).accessibilityLabel("実行中")
    } else if worktree.setupStatus == .failed {
      StatusDot(color: Flexoki.re)
    } else {
      Color.clear
    }
  }
}

/// What the worktree is doing, and what git says of it.
private struct WorktreeNote: View {
  let worktree: SidebarState.Worktree
  let git: WorktreeGitState?

  var body: some View {
    HStack(spacing: 6) {
      if worktree.approvalCount > 0 { ApprovalsText(count: worktree.approvalCount) }
      if worktree.deleting {
        Text("削除中…")
      } else if worktree.setupStatus == .running {
        Text("セットアップ中…")
      } else if worktree.setupStatus == .failed {
        Text("セットアップ失敗").foregroundStyle(Flexoki.reTx)
      }
      if let git {
        HStack(spacing: 4) {
          if git.ahead > 0 { Text("↑\(git.ahead)").help("Upstream より先のコミット") }
          if git.behind > 0 { Text("↓\(git.behind)").help("Upstream より遅れているコミット") }
          if git.changedFiles > 0 {
            Text("\(git.changedFiles)")
              .font(.system(size: 10))
              .padding(.horizontal, 4)
              .frame(minWidth: 16, minHeight: 16)
              .overlay { Capsule().strokeBorder(Flexoki.ui3) }
              .help("変更ファイル \(git.changedFiles) 件")
              .accessibilityLabel("変更ファイル \(git.changedFiles) 件")
          }
        }
      }
    }
    .font(.system(size: 11))
    .monospacedDigit()
    .foregroundStyle(Flexoki.tx2)
    .fixedSize()
  }
}

private struct ApprovalsText: View {
  let count: Int

  var body: some View {
    Text("承認待ち \(count)").font(.system(size: 11)).monospacedDigit().foregroundStyle(Flexoki.yeTx).fixedSize()
  }
}

/// A row as wide as the sidebar that does one thing when pressed, filled while it is the one shown or under the pointer.
/// That is told from outside, where the buttons over the row count as the row.
private struct SidebarRow<Content: View>: View {
  var isActive = false
  let isHovered: Bool
  let action: () -> Void
  @ViewBuilder let content: Content

  var body: some View {
    Button(action: action) {
      HStack(spacing: 10) { content }
        .font(.system(size: 13))
        .lineLimit(1)
        .padding(.horizontal, 10)
        .frame(maxWidth: .infinity, minHeight: 32, maxHeight: 32, alignment: .leading)
        .background(isActive ? Flexoki.side3 : isHovered ? Flexoki.side2 : .clear, in: .rect(cornerRadius: 8))
        .contentShape(.rect)
    }
    .buttonStyle(SidebarRowStyle())
  }
}

/// Does not dim what is pressed: the row is large, and it is filled already.
private struct SidebarRowStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View { configuration.label }
}

private struct SidebarIcon: View {
  let icon: PageIcon

  var body: some View {
    icon.image().foregroundStyle(Flexoki.tx2).accessibilityHidden(true)
  }
}

private struct SidebarIconButton: View {
  let label: String
  let icon: PageIcon
  var size: CGFloat = 16
  var isPulsing = false
  /// Lit as a circle, as the button that opens a tab is. Those in a row are lit as the row.
  var isRound = false
  let action: () -> Void
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    Button(action: action) {
      if isPulsing && !reduceMotion {
        icon.image(size: size)
          .phaseAnimator([1, 0.5]) {
            $0.opacity($1)
          } animation: { _ in
            .easeInOut(duration: 1)
          }
      } else {
        icon.image(size: size)
      }
    }
    .buttonStyle(SidebarIconButtonStyle(isRound: isRound))
    .accessibilityLabel(label)
  }
}

/// As `iconButtonClass` in the page.
private struct SidebarIconButtonStyle: ButtonStyle {
  let isRound: Bool

  func makeBody(configuration: Configuration) -> some View { Icon(configuration: configuration, isRound: isRound) }

  private struct Icon: View {
    let configuration: Configuration
    let isRound: Bool
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isHovered = false

    var body: some View {
      let isLit = isHovered && isEnabled
      configuration.label
        .foregroundStyle(isLit ? Flexoki.tx : Flexoki.tx2)
        .frame(width: 28, height: 28)
        .background(isLit ? Flexoki.ui : .clear, in: .rect(cornerRadius: isRound ? 14 : 6))
        .contentShape(.rect)
        .opacity(isEnabled ? 1 : 0.45)
        .scaleEffect(configuration.isPressed && !reduceMotion ? 0.95 : 1)
        .animation(.easeOut(duration: configuration.isPressed ? 0.08 : 0.15), value: configuration.isPressed)
        .onHover { isHovered = $0 }
    }
  }
}

/// Says by its color how a thread or a worktree is.
struct StatusDot: View {
  let color: Color
  var isPulsing = false

  var body: some View {
    // While it pulses the image only keeps the room, and what VoiceOver says of it.
    Image(systemName: "circle.fill")
      .font(.system(size: 7))
      .foregroundStyle(isPulsing ? .clear : color)
      .overlay {
        if isPulsing {
          LoopingShape(shape: Circle(), color: color, motion: .pulse)
            .frame(width: 7, height: 7)
            .accessibilityHidden(true)
        }
      }
  }
}
