import HiramakeCore
import SwiftUI

/// The projects and their worktrees, of which the page shows the picked one. It looks as the page does, in the colors
/// and sizes of its theme, and not as the system's own lists.
struct SidebarView: View {
  let frame: WindowFrame
  let onOpenSettings: () -> Void
  let onOpenResources: () -> Void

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
      SidebarFooter(
        frame: frame, state: state, onOpenSettings: onOpenSettings, onOpenResources: onOpenResources)
    }
    .foregroundStyle(Flexoki.tx)
    .background { Flexoki.side.ignoresSafeArea() }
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

/// Stays below the projects while they scroll: the settings and the resources, which have windows of their own, and at
/// the other end the button that adds a project.
private struct SidebarFooter: View {
  let frame: WindowFrame
  let state: SidebarState?
  let onOpenSettings: () -> Void
  let onOpenResources: () -> Void

  var body: some View {
    HStack(spacing: 4) {
      SidebarIconButton(label: "設定", icon: .settings, isRound: true, action: onOpenSettings).help("設定")
      SidebarIconButton(label: "リソース", icon: .pulse, isRound: true, action: onOpenResources).help("リソース")
      Spacer()
      AddProjectButton(frame: frame, isAdding: state?.addingProject ?? false)
        .disabled(state?.addingProject == true || state?.connected != true)
    }
    // The icons are in line with those of the rows.
    .padding(.horizontal, 12)
    .padding(.vertical, 8)
  }
}

/// Opens a menu of the ways to add a project.
private struct AddProjectButton: View {
  let frame: WindowFrame
  let isAdding: Bool
  @State private var menu = ListMenu()

  var body: some View {
    // The keys and VoiceOver press this one, the pointer what lies over it.
    SidebarIconButton(label: "プロジェクトを追加", icon: .folderPlus, isRound: true, isOpen: menu.popup.isOpen) {
      menu.toggle(actions)
    }
    .opens(menu, actions)
    .help(isAdding ? "プロジェクトを追加中…" : "プロジェクトを追加")
  }

  private var actions: [[MenuAction]] {
    [
      [
        MenuAction("プロジェクトを作成…", icon: .folderPlus) { frame.perform(.createProject) },
        MenuAction("既存のフォルダを選択…", icon: .folder) { frame.perform(.addExistingProject) },
      ]
    ]
  }
}

private struct NoProjects: View {
  let isConnected: Bool

  var body: some View {
    Text(isConnected ? "プロジェクトがまだありません。下のボタンから作成するか、既存のフォルダを選択してください。" : "サーバー接続を待機中…")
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

/// The project's icon, which turns into a chevron while the pointer is on the row, its name, and what can be done with
/// it.
private struct ProjectRow: View, @MainActor Equatable {
  let frame: WindowFrame
  let state: ProjectRowState
  @State private var isPickingIcon = false
  @State private var isHovered = false
  @State private var isRenaming = false
  @State private var menu = ListMenu()

  static func == (a: Self, b: Self) -> Bool { a.frame === b.frame && a.state == b.state }

  var body: some View {
    if isRenaming {
      ProjectNameField(icon: project.icon, name: project.name) { name in
        isRenaming = false
        if let name, name != project.name { frame.perform(.renameProject(cwd: project.cwd, name: name)) }
      }
    } else {
      row
    }
  }

  private var row: some View {
    SidebarRow(isLit: isHovered || menu.popup.isOpen || isPickingIcon, action: toggle) {
      Group {
        if isHovered {
          PageIcon.chevronRight.image().rotationEffect(.degrees(project.collapsed ? 0 : 90))
        } else {
          ProjectIconView(icon: project.icon)
        }
      }
      .foregroundStyle(Flexoki.tx2)
      .accessibilityHidden(true)
      Text(project.name).truncationMode(.tail).layoutPriority(1)
      if let disambiguator = project.disambiguator {
        Text(disambiguator).font(.system(size: 11)).foregroundStyle(Flexoki.tx2)
      }
      Spacer(minLength: 0)
      if project.collapsed && !showsActions {
        if project.approvalCount > 0 {
          // As in the row of a worktree, which is folded away.
          HStack(spacing: 6) {
            WaitingIcon().accessibilityHidden(true)
            ApprovalsText(count: project.approvalCount)
          }
        } else if project.unreadCount > 0 {
          UnreadDot(count: project.unreadCount)
        }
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
    .instantPopover(isPresented: $isPickingIcon, edge: .maxX, takesKeyboard: true) {
      ProjectIconPicker(icon: project.icon) {
        isPickingIcon = false
        pickIcon($0)
      }
    }
    .contextMenu(
      menu,
      [
        [
          MenuAction("新しい Worktree", icon: .plus, isEnabled: state.canCreate, action: createWorktree),
          MenuAction("名前を変更", icon: .pencil, isEnabled: state.canRename) { isRenaming = true },
          MenuAction("アイコンを変更…", icon: .photo, isEnabled: state.canChangeIcon) { isPickingIcon = true },
        ],
        [MenuAction("プロジェクトを削除…", icon: .trash, isEnabled: state.canRemove, action: remove)],
      ])
  }

  private var project: SidebarState.Project { state.project }
  private var showsActions: Bool { isHovered || project.creating }

  private func toggle() { frame.perform(.toggleProject(cwd: project.cwd, open: project.collapsed)) }
  private func createWorktree() { frame.perform(.createWorktree(projectCwd: project.cwd)) }
  private func remove() { frame.perform(.removeProject(cwd: project.cwd)) }

  private func pickIcon(_ pick: ProjectIconPicker.Pick) {
    switch pick {
    case .icon(let icon): frame.perform(.pickProjectIcon(cwd: project.cwd, icon: icon?.text))
    case .file:
      Task {
        guard let icon = await ProjectIcon.fromFile() else { return }
        frame.perform(.pickProjectIcon(cwd: project.cwd, icon: icon.text))
      }
    }
  }
}

/// In place of the project's row while the user types a name for it. Enter or going elsewhere keeps what is typed, Esc
/// does not.
private struct ProjectNameField: View {
  let icon: String?
  /// Gets nil if the name is to stay.
  let onEnd: (String?) -> Void
  @State private var name: String
  @State private var hasEnded = false
  @FocusState private var isTyping: Bool

  init(icon: String?, name: String, onEnd: @escaping (String?) -> Void) {
    self.icon = icon
    self.onEnd = onEnd
    _name = State(initialValue: name)
  }

  var body: some View {
    HStack(spacing: 10) {
      ProjectIconView(icon: icon).foregroundStyle(Flexoki.tx2).accessibilityHidden(true)
      TextField("プロジェクト名", text: $name, prompt: Text("フォルダ名を使用").foregroundStyle(Flexoki.tx3))
        .labelsHidden()
        .textFieldStyle(.plain)
        .focused($isTyping)
        .onSubmit { end(name) }
        .onExitCommand { end(nil) }
    }
    .sidebarRow(fill: Flexoki.bg)
    .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Flexoki.cy) }
    .onAppear { isTyping = true }
    .onChange(of: isTyping) { if !isTyping { end(name) } }
    .onDisappear { end(name) }
  }

  /// Once: the field also loses the focus as it goes away.
  private func end(_ name: String?) {
    guard !hasEnded else { return }
    hasEnded = true
    onEnd(name)
  }
}

private struct WorktreeRow: View, @MainActor Equatable {
  let frame: WindowFrame
  let state: WorktreeRowState
  @State private var isHovered = false
  @State private var menu = ListMenu()

  static func == (a: Self, b: Self) -> Bool { a.frame === b.frame && a.state == b.state }

  var body: some View {
    SidebarRow(isActive: state.isActive, isLit: isHovered || menu.popup.isOpen, action: select) {
      WorktreeMark(worktree: worktree).frame(width: 16, height: 16)
      HStack(spacing: 6) {
        NameText(text: worktree.label, isNaming: worktree.naming, color: nameColor).foregroundStyle(nameColor)
        if worktree.isRoot {
          PageIcon.star.image(size: 12)
            .foregroundStyle(Flexoki.tx2)
            .accessibilityLabel("メイン Worktree")
            .help("メイン Worktree")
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
    .contextMenu(menu, actions)
  }

  private var actions: [[MenuAction]] {
    var groups = [
      [
        MenuAction("エディターで開く", icon: .code, isEnabled: state.isConnected) {
          frame.perform(.openInEditor(path: worktree.path))
        },
        MenuAction("ターミナルで開く", icon: .terminal, isEnabled: state.isConnected) {
          frame.perform(.openInTerminal(path: worktree.path))
        },
        MenuAction("パスをコピー", icon: .copy) { frame.perform(.copyPath(worktree.path)) },
      ]
    ]
    if worktree.hasSetup {
      let canRun = state.isConnected && worktree.setupStatus != .running
      groups.append([
        MenuAction("セットアップを実行", icon: .play, isEnabled: canRun) { frame.perform(.runSetup(path: worktree.path)) }
      ])
    }
    if !worktree.isRoot {
      groups.append([MenuAction("Worktree を削除…", icon: .trash, isEnabled: state.canRemove, action: remove)])
    }
    return groups
  }

  private var worktree: SidebarState.Worktree { state.worktree }
  private var nameColor: Color { worktree.unnamed ? Flexoki.tx2 : Flexoki.tx }

  private func select() { frame.perform(.selectWorktree(path: worktree.path)) }
  private func remove() { frame.perform(.removeWorktree(path: worktree.path)) }
}

/// How the worktree is, first what asks something of the user: an approval, then a thread to read. After that comes that
/// it is at work or could not be set up, which its note says too. The place is kept without any, so that the names line
/// up with the project's.
private struct WorktreeMark: View {
  let worktree: SidebarState.Worktree

  var body: some View {
    if worktree.approvalCount > 0 {
      // The note says how many.
      WaitingIcon().accessibilityHidden(true)
    } else if worktree.unreadCount > 0 {
      UnreadDot(count: worktree.unreadCount)
    } else if worktree.runningCount > 0 || worktree.setupStatus == .running {
      LoadingIcon().accessibilityLabel("実行中")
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
          if git.ahead > 0 { Text("↑\(git.ahead)").help("リモートより \(git.ahead) コミット進んでいます") }
          if git.behind > 0 { Text("↓\(git.behind)").help("リモートより \(git.behind) コミット遅れています") }
          if git.changedFiles > 0 {
            Text("\(git.changedFiles)")
              .font(.system(size: 10))
              .padding(.horizontal, 4)
              .frame(minWidth: 16, minHeight: 16)
              .overlay { Capsule().strokeBorder(Flexoki.ui3) }
              .help("変更ファイル \(git.changedFiles) 件")
              .accessibilityLabel("変更ファイル \(git.changedFiles) 件")
          }
          // At the end, so that they line up from row to row.
          if let pullRequest = git.pullRequest {
            if pullRequest.checksFailed { ChecksFailedIcon() }
            PullRequestIcon(pullRequest: pullRequest)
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

/// Whether the worktree's pull request is open, a draft or merged, in the colors that GitHub has for it. Red is one that
/// was closed there, so failed checks have a mark of their own.
private struct PullRequestIcon: View {
  let pullRequest: WorktreeGitState.PullRequest

  var body: some View {
    let (icon, color) = look
    icon.image(size: 14)
      .foregroundStyle(color)
      .help(pullRequest.label)
      .accessibilityLabel(pullRequest.label)
  }

  private var look: (PageIcon, Color) {
    switch pullRequest.state {
    case .open: (.gitPullRequest, Flexoki.gr)
    case .draft: (.gitPullRequestDraft, Flexoki.tx2)
    case .merged: (.gitMerge, Flexoki.pu)
    }
  }
}

/// That CI has failed. While it runs or once it has passed there is nothing to do about it, and so no mark.
private struct ChecksFailedIcon: View {
  var body: some View {
    PageIcon.close.image(size: 12).foregroundStyle(Flexoki.re).help("CI 失敗").accessibilityLabel("CI 失敗")
  }
}

private struct ApprovalsText: View {
  let count: Int

  var body: some View {
    Text("承認待ち \(count)").font(.system(size: 11)).monospacedDigit().foregroundStyle(Flexoki.yeTx).fixedSize()
  }
}

/// A row as wide as the sidebar that does one thing when pressed, filled while it is the one shown, or is lit: under the
/// pointer, or with its menu open. That is told from outside, where the buttons over the row count as the row.
private struct SidebarRow<Content: View>: View {
  var isActive = false
  let isLit: Bool
  let action: () -> Void
  @ViewBuilder let content: Content

  var body: some View {
    Button(action: action) {
      HStack(spacing: 10) { content }
        .sidebarRow(fill: isActive ? Flexoki.side3 : isLit ? Flexoki.side2 : .clear)
        .contentShape(.rect)
    }
    .buttonStyle(SidebarRowStyle())
  }
}

extension View {
  /// The measures and the text of a row.
  fileprivate func sidebarRow(fill: Color) -> some View {
    font(.system(size: 13))
      .lineLimit(1)
      .padding(.horizontal, 10)
      .frame(maxWidth: .infinity, minHeight: 32, maxHeight: 32, alignment: .leading)
      .background(fill, in: .rect(cornerRadius: 8))
  }
}

/// Does not dim what is pressed: the row is large, and it is filled already.
private struct SidebarRowStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View { configuration.label }
}

private struct SidebarIconButton: View {
  let label: String
  let icon: PageIcon
  var size: CGFloat = 16
  var isPulsing = false
  /// Lit as a circle, as the button that opens a tab is. Those in a row are lit as the row.
  var isRound = false
  /// Stays lit while the menu it opens is there.
  var isOpen = false
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      icon.image(size: size).modifier(Pulsing(isOn: isPulsing))
    }
    .buttonStyle(SidebarIconButtonStyle(isRound: isRound, isOpen: isOpen))
    .accessibilityLabel(label)
  }
}

/// As `iconButtonClass` in the page.
private struct SidebarIconButtonStyle: ButtonStyle {
  let isRound: Bool
  let isOpen: Bool

  func makeBody(configuration: Configuration) -> some View {
    Icon(configuration: configuration, isRound: isRound, isOpen: isOpen)
  }

  private struct Icon: View {
    let configuration: Configuration
    let isRound: Bool
    let isOpen: Bool
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isHovered = false

    var body: some View {
      let isLit = (isHovered || isOpen) && isEnabled
      configuration.label
        .foregroundStyle(isLit ? Flexoki.tx : Flexoki.tx2)
        .frame(width: 28, height: 28)
        .background(isLit ? Flexoki.ui : .clear, in: .rect(cornerRadius: isRound ? 14 : 8))
        .contentShape(.rect)
        .opacity(isEnabled ? 1 : 0.45)
        .scaleEffect(configuration.isPressed && !reduceMotion ? 0.95 : 1)
        .animation(.easeOut(duration: configuration.isPressed ? 0.08 : 0.15), value: configuration.isPressed)
        .onHover { isHovered = $0 }
    }
  }
}

private struct UnreadDot: View {
  let count: Int

  var body: some View {
    StatusDot(color: Flexoki.ye).accessibilityElement().accessibilityLabel("未読 \(count) 件").help("未読 \(count) 件")
  }
}

/// Something waits for an answer of the user's.
struct WaitingIcon: View {
  var body: some View { PageIcon.question.image(size: 14).foregroundStyle(Flexoki.ye) }
}

/// Says by its color how a thread or a worktree is: unread in yellow, failed in red.
struct StatusDot: View {
  let color: Color

  var body: some View { Circle().fill(color).frame(width: 7, height: 7) }
}
