import HiramakeCore
import SwiftUI

/// The projects, the repositories and the worktrees of both, of which the page shows the picked one. It looks as the page does, in the colors
/// and sizes of its theme, and not as the system's own lists.
struct SidebarView: View {
  let frame: WindowFrame
  let onOpenSettings: () -> Void
  let onOpenResources: () -> Void
  @Environment(Preferences.self) private var preferences

  var body: some View {
    let state = frame.sidebar
    VStack(spacing: 0) {
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          if let state, !state.projects.isEmpty || !state.repositories.isEmpty {
            ProjectsHeading(frame: frame, isCreating: state.creatingProject, isConnected: state.connected)
            VStack(spacing: 12) {
              ForEach(state.projects) { ProjectGroup(frame: frame, state: state, project: $0) }
            }
            .padding(.bottom, 12)
          }
          SidebarHeading(title: preferences.language.strings.sidebar.repositories)
          if let state, !state.repositories.isEmpty {
            VStack(spacing: 12) {
              ForEach(state.repositories) { RepositoryGroup(frame: frame, state: state, repository: $0) }
            }
          } else {
            NoRepositories(isConnected: state?.connected ?? false)
          }
        }
        // Also while there is nothing in it as wide as the sidebar.
        .frame(maxWidth: .infinity, alignment: .leading)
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

/// With a button at its end that has the page show the form for another one.
private struct ProjectsHeading: View {
  @Environment(Preferences.self) private var preferences
  let frame: WindowFrame
  /// The page shows the form.
  let isCreating: Bool
  let isConnected: Bool

  var body: some View {
    let s = preferences.language.strings.sidebar
    HStack(spacing: 0) {
      SidebarHeading(title: s.projects)
      Spacer(minLength: 0)
      SidebarIconButton(label: s.newProject, icon: .plus, size: 18, isOpen: isCreating) {
        frame.perform(.createProject)
      }
      .help(s.newProject)
      .disabled(!isConnected)
    }
    // In line with the button of a repository's row.
    .padding(.trailing, 4)
  }
}

private struct SidebarHeading: View {
  let title: String

  var body: some View {
    Text(title)
      .font(.system(size: 12))
      .foregroundStyle(Flexoki.tx2)
      .accessibilityAddTraits(.isHeader)
      .padding(.horizontal, 10)
      .frame(height: 32)
  }
}

/// Stays below the repositories while they scroll: the settings and the resources, which have windows of their own, and at
/// the other end the button that adds a repository.
private struct SidebarFooter: View {
  @Environment(Preferences.self) private var preferences
  let frame: WindowFrame
  let state: SidebarState?
  let onOpenSettings: () -> Void
  let onOpenResources: () -> Void

  var body: some View {
    let s = preferences.language.strings.sidebar
    HStack(spacing: 4) {
      SidebarIconButton(label: s.settings, icon: .settings, isRound: true, action: onOpenSettings).help(s.settings)
      SidebarIconButton(label: s.resources, icon: .pulse, isRound: true, action: onOpenResources).help(s.resources)
      Spacer()
      AddRepositoryButton(frame: frame, isAdding: state?.addingRepository ?? false)
        .disabled(state?.addingRepository == true || state?.connected != true)
    }
    // The icons are in line with those of the rows.
    .padding(.horizontal, 12)
    .padding(.vertical, 8)
  }
}

/// Opens a menu of the ways to add a repository.
private struct AddRepositoryButton: View {
  @Environment(Preferences.self) private var preferences
  let frame: WindowFrame
  let isAdding: Bool
  @State private var menu = ListMenu()

  var body: some View {
    let s = preferences.language.strings.sidebar
    // The keys and VoiceOver press this one, the pointer what lies over it.
    SidebarIconButton(label: s.addRepository, icon: .folderPlus, isRound: true, isOpen: menu.popup.isOpen) {
      menu.toggle(actions)
    }
    .opens(menu, actions)
    .help(isAdding ? s.addingRepository : s.addRepository)
  }

  private var actions: [[MenuAction]] {
    let s = preferences.language.strings.repository
    return [
      [
        MenuAction(s.create, icon: .folderPlus) { frame.perform(.createRepository) },
        MenuAction(s.addExisting, icon: .folder) { frame.perform(.addExistingRepository) },
      ]
    ]
  }
}

private struct NoRepositories: View {
  @Environment(Preferences.self) private var preferences
  let isConnected: Bool

  var body: some View {
    let s = preferences.language.strings
    Text(isConnected ? s.sidebar.empty : s.common.waitingForServer)
      .font(.system(size: 12))
      .foregroundStyle(Flexoki.tx2)
      .padding(.vertical, 4)
      .padding(.horizontal, 10)
  }
}

private struct ProjectGroup: View {
  @Environment(Preferences.self) private var preferences
  let frame: WindowFrame
  let state: SidebarState
  let project: SidebarState.Project

  var body: some View {
    WorktreeGroup(frame: frame, state: state, worktrees: project.worktrees, isCollapsed: project.collapsed) {
      ProjectRow(frame: frame, state: state.row(of: project), language: preferences.language).equatable()
    }
  }
}

private struct RepositoryGroup: View {
  @Environment(Preferences.self) private var preferences
  let frame: WindowFrame
  let state: SidebarState
  let repository: SidebarState.Repository

  var body: some View {
    WorktreeGroup(frame: frame, state: state, worktrees: repository.worktrees, isCollapsed: repository.collapsed) {
      RepositoryRow(frame: frame, state: state.row(of: repository), language: preferences.language).equatable()
    }
  }
}

/// The row of a repository or a project, and under it, unless it is collapsed, those of its worktrees.
private struct WorktreeGroup<Head: View>: View {
  @Environment(Preferences.self) private var preferences
  let frame: WindowFrame
  let state: SidebarState
  let worktrees: [SidebarState.Worktree]
  let isCollapsed: Bool
  @ViewBuilder let head: Head
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    let language = preferences.language
    VStack(spacing: 1) {
      head
      if !isCollapsed {
        VStack(spacing: 1) {
          ForEach(worktrees) {
            WorktreeRow(
              frame: frame, state: state.row(of: $0, git: frame.git[$0.path], runs: frame.runs[$0.path]),
              language: language
            ).equatable()
          }
        }
        .transition(.opacity)
      }
    }
    .clipped()
    .animation(reduceMotion ? nil : .timingCurve(0.22, 1, 0.36, 1, duration: 0.25), value: isCollapsed)
  }
}

/// The project's name, which opens the thread of its lead, and how it is. Its icon turns into a chevron while the pointer
/// is on the row, a button of its own that folds the threads away.
private struct ProjectRow: View, @MainActor Equatable {
  let frame: WindowFrame
  let state: ProjectRowState
  let language: AppLanguage
  @State private var isHovered = false
  @State private var isRenaming = false
  @State private var menu = ListMenu()

  static func == (a: Self, b: Self) -> Bool {
    a.frame === b.frame && a.state == b.state && a.language == b.language
  }

  var body: some View {
    if isRenaming {
      RowNameField(label: language.strings.sidebar.projectName, name: project.name) {
        PageIcon.flag.image()
      } onEnd: { name in
        isRenaming = false
        // A project always has a name.
        guard let name, name != project.name, !name.allSatisfy(\.isWhitespace) else { return }
        frame.perform(.renameProject(projectId: project.projectId, name: name))
      }
    } else {
      row
    }
  }

  private var row: some View {
    let s = language.strings.sidebar
    let toggleLabel = project.collapsed ? s.showProjectThreads(name: project.name) : s.hideProjectThreads(name: project.name)
    return SidebarRow(isActive: state.isActive, isLit: isHovered || menu.popup.isOpen, action: select) {
      PageIcon.flag.image()
        .foregroundStyle(Flexoki.tx2)
        .opacity(showsToggle ? 0 : 1)
        .accessibilityHidden(true)
      Text(project.name).truncationMode(.tail).layoutPriority(1)
      Spacer(minLength: 0)
      ProjectNote(project: project, language: language)
    }
    .accessibilityAddTraits(state.isActive ? .isSelected : [])
    // The button for it is only there for the pointer.
    .accessibilityActions {
      if state.hasWorktrees { Button(toggleLabel, action: toggle) }
    }
    .overlay(alignment: .leading) {
      if state.hasWorktrees {
        SidebarIconButton(label: toggleLabel, icon: .chevronRight, action: toggle)
          .rotationEffect(.degrees(project.collapsed ? 0 : 90))
          .help(toggleLabel)
          // Over the icon.
          .padding(.leading, 4)
          .opacity(showsToggle ? 1 : 0)
      }
    }
    .onHover { isHovered = $0 }
    .help(project.name)
    .contextMenu(
      menu,
      [
        [
          project.paused
            ? MenuAction(s.resumeProject, icon: .play, isEnabled: state.canChange) {
              frame.perform(.resumeProject(projectId: project.projectId))
            }
            : MenuAction(s.pauseProject, icon: .clockPause, isEnabled: state.canChange) {
              frame.perform(.pauseProject(projectId: project.projectId))
            },
          MenuAction(s.renameProject, icon: .pencil, isEnabled: state.canChange) { isRenaming = true },
        ],
        [
          MenuAction(s.deleteProject, icon: .trash, isEnabled: state.canDelete) {
            frame.perform(.deleteProject(projectId: project.projectId))
          }
        ],
      ])
  }

  private var project: SidebarState.Project { state.project }
  private var showsToggle: Bool { isHovered && state.hasWorktrees }

  private func select() { frame.perform(.selectWorktree(path: project.path)) }
  private func toggle() { frame.perform(.toggleProject(projectId: project.projectId, open: project.collapsed)) }
}

/// How the lead is, and also the threads while they are folded away: first what asks something of the user, then that all
/// is paused, and last that it is at work.
private struct ProjectNote: View {
  let project: SidebarState.Project
  let language: AppLanguage

  var body: some View {
    let s = language.strings
    Group {
      if project.deleting {
        Text(s.sidebar.deleting)
      } else if project.approvalCount > 0 {
        HStack(spacing: 6) {
          WaitingIcon().accessibilityHidden(true)
          Text(s.sidebar.needsYouCount(count: "\(project.approvalCount)")).foregroundStyle(Flexoki.yeTx)
        }
      } else if project.unreadCount > 0 {
        UnreadDot(count: project.unreadCount, failedCount: project.failedCount, language: language)
      } else if project.paused {
        Text(s.sidebar.projectPaused)
      } else if project.runningCount > 0 {
        LoadingIcon().accessibilityElement().accessibilityLabel(s.common.running)
      }
    }
    .font(.system(size: 11))
    .monospacedDigit()
    .foregroundStyle(Flexoki.tx2)
    .fixedSize()
  }
}

/// The repository's icon, which turns into a chevron while the pointer is on the row, its name, and what can be done with
/// it.
private struct RepositoryRow: View, @MainActor Equatable {
  let frame: WindowFrame
  let state: RepositoryRowState
  let language: AppLanguage
  @State private var isPickingIcon = false
  @State private var isHovered = false
  @State private var isRenaming = false
  @State private var menu = ListMenu()

  static func == (a: Self, b: Self) -> Bool {
    a.frame === b.frame && a.state == b.state && a.language == b.language
  }

  var body: some View {
    if isRenaming {
      let s = language.strings.sidebar
      RowNameField(label: s.repositoryName, prompt: s.repositoryNamePrompt, name: repository.name) {
        RepositoryIconView(icon: repository.icon)
      } onEnd: { name in
        isRenaming = false
        if let name, name != repository.name { frame.perform(.renameRepository(cwd: repository.cwd, name: name)) }
      }
    } else {
      row
    }
  }

  private var row: some View {
    let s = language.strings
    return SidebarRow(isLit: isHovered || menu.popup.isOpen || isPickingIcon, action: toggle) {
      Group {
        if isHovered {
          PageIcon.chevronRight.image().rotationEffect(.degrees(repository.collapsed ? 0 : 90))
        } else {
          RepositoryIconView(icon: repository.icon)
        }
      }
      .foregroundStyle(Flexoki.tx2)
      .accessibilityHidden(true)
      Text(repository.name).truncationMode(.tail).layoutPriority(1)
      if let disambiguator = repository.disambiguator {
        Text(disambiguator).font(.system(size: 11)).foregroundStyle(Flexoki.tx2)
      }
      Spacer(minLength: 0)
      if repository.collapsed && !showsActions {
        // As in the row of a worktree, which is folded away.
        if repository.approvalCount > 0 {
          HStack(spacing: 6) {
            WaitingIcon().accessibilityHidden(true)
            ApprovalsText(count: repository.approvalCount, language: language)
          }
        } else if repository.unreadCount > 0 {
          UnreadDot(count: repository.unreadCount, failedCount: repository.failedCount, language: language)
        } else if repository.runningCount > 0 {
          LoadingIcon().accessibilityElement().accessibilityLabel(s.common.running)
        }
      }
      // Room for the buttons, which are not part of the row's own.
      if showsActions { Color.clear.frame(width: 48, height: 1) }
    }
    .accessibilityValue(repository.collapsed ? s.sidebar.collapsed : s.sidebar.expanded)
    .overlay(alignment: .trailing) {
      HStack(spacing: 0) {
        SidebarIconButton(
          label: s.sidebar.removeRepositoryLabel(name: repository.name), icon: .trash, size: 14, action: remove
        )
        .help(s.sidebar.removeRepository)
        .disabled(!state.canRemove)
        SidebarIconButton(
          label: s.sidebar.newWorktreeForRepository(name: repository.name), icon: .plus, size: 18,
          isPulsing: repository.creating, action: createWorktree
        )
        .help(repository.creating ? s.sidebar.creatingWorktree : s.common.newWorktree)
        .disabled(!state.canCreate)
      }
      .padding(.trailing, 4)
      .opacity(showsActions ? 1 : 0)
    }
    .onHover { isHovered = $0 }
    .help(repository.cwd)
    .instantPopover(isPresented: $isPickingIcon, edge: .maxX, takesKeyboard: true) {
      RepositoryIconPicker(icon: repository.icon) {
        isPickingIcon = false
        pickIcon($0)
      }
    }
    .contextMenu(
      menu,
      [
        [
          MenuAction(s.common.newWorktree, icon: .plus, isEnabled: state.canCreate, action: createWorktree),
          MenuAction(s.sidebar.rename, icon: .pencil, isEnabled: state.canRename) { isRenaming = true },
          MenuAction(s.sidebar.changeIcon, icon: .photo, isEnabled: state.canChangeIcon) { isPickingIcon = true },
        ],
        [MenuAction(s.sidebar.removeRepositoryEllipsis, icon: .trash, isEnabled: state.canRemove, action: remove)],
      ])
  }

  private var repository: SidebarState.Repository { state.repository }
  private var showsActions: Bool { isHovered || repository.creating }

  private func toggle() { frame.perform(.toggleRepository(cwd: repository.cwd, open: repository.collapsed)) }
  private func createWorktree() { frame.perform(.createWorktree(repositoryCwd: repository.cwd)) }
  private func remove() { frame.perform(.removeRepository(cwd: repository.cwd)) }

  private func pickIcon(_ pick: RepositoryIconPicker.Pick) {
    switch pick {
    case .icon(let icon): frame.perform(.pickRepositoryIcon(cwd: repository.cwd, icon: icon?.text))
    case .file:
      Task {
        guard let icon = await RepositoryIcon.fromFile(in: language) else { return }
        frame.perform(.pickRepositoryIcon(cwd: repository.cwd, icon: icon.text))
      }
    }
  }
}

/// In place of the row of a repository or a project while the user types a name for it. Enter or going elsewhere keeps
/// what is typed, Esc does not.
private struct RowNameField<Icon: View>: View {
  let label: String
  /// What a blank name stands for.
  let prompt: String
  let icon: Icon
  /// Gets nil if the name is to stay.
  let onEnd: (String?) -> Void
  @State private var name: String
  @State private var hasEnded = false
  @FocusState private var isTyping: Bool

  init(
    label: String, prompt: String = "", name: String, @ViewBuilder icon: () -> Icon, onEnd: @escaping (String?) -> Void
  ) {
    self.label = label
    self.prompt = prompt
    self.icon = icon()
    self.onEnd = onEnd
    _name = State(initialValue: name)
  }

  var body: some View {
    HStack(spacing: 10) {
      icon.foregroundStyle(Flexoki.tx2).accessibilityHidden(true)
      TextField(label, text: $name, prompt: Text(prompt).foregroundStyle(Flexoki.tx3))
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
  let language: AppLanguage
  @State private var isHovered = false
  @State private var menu = ListMenu()

  static func == (a: Self, b: Self) -> Bool {
    a.frame === b.frame && a.state == b.state && a.language == b.language
  }

  var body: some View {
    let s = language.strings.sidebar
    SidebarRow(isActive: state.isActive, isLit: isHovered || menu.popup.isOpen, action: select) {
      WorktreeMark(worktree: worktree, language: language).frame(width: 16, height: 16)
      HStack(spacing: 6) {
        NameText(text: worktree.label, isNaming: worktree.naming, color: nameColor).foregroundStyle(nameColor)
        if worktree.isRoot {
          PageIcon.star.image(size: 12)
            .foregroundStyle(Flexoki.tx2)
            .accessibilityLabel(s.mainWorktree)
            .help(s.mainWorktree)
        }
      }
      Spacer(minLength: 0)
      // It makes way for the button, but keeps its room, so the name stays as it is.
      WorktreeNote(state: state, language: language).opacity(isHovered && state.canRemove ? 0 : 1)
    }
    .accessibilityAddTraits(state.isActive ? .isSelected : [])
    .overlay(alignment: .trailing) {
      if !worktree.isRoot {
        SidebarIconButton(label: s.removeWorktreeLabel(name: worktree.label), icon: .trash, size: 14, action: remove)
          .help(s.removeWorktree)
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
    let s = language.strings.sidebar
    var groups = [
      [
        MenuAction(s.openInEditor, icon: .code, isEnabled: state.isConnected) {
          frame.perform(.openInEditor(path: worktree.path))
        },
        MenuAction(s.openInTerminal, icon: .terminal, isEnabled: state.isConnected) {
          frame.perform(.openInTerminal(path: worktree.path))
        },
        MenuAction(s.copyPath, icon: .copy) { frame.perform(.copyPath(worktree.path)) },
      ]
    ]
    if worktree.hasSetup {
      let canRun = state.isConnected && worktree.setupStatus != .running
      groups.append([
        MenuAction(s.runSetup, icon: .play, isEnabled: canRun) { frame.perform(.runSetup(path: worktree.path)) }
      ])
    }
    if !worktree.isRoot {
      groups.append([MenuAction(s.removeWorktreeEllipsis, icon: .trash, isEnabled: state.canRemove, action: remove)])
    }
    return groups
  }

  private var worktree: SidebarState.Worktree { state.worktree }
  private var nameColor: Color { worktree.unnamed ? Flexoki.tx2 : Flexoki.tx }

  private func select() { frame.perform(.selectWorktree(path: worktree.path)) }
  private func remove() { frame.perform(.removeWorktree(path: worktree.path)) }
}

/// How the worktree is, first what asks something of the user: an approval, then a thread to read. After that comes that
/// it is at work, could not be set up or was stopped, of which its note says more. The place is kept without any, so that
/// the names line up with the repository's.
private struct WorktreeMark: View {
  let worktree: SidebarState.Worktree
  let language: AppLanguage

  var body: some View {
    if worktree.approvalCount > 0 || worktree.projectStatus == .needsYou {
      // The note says how many, or that it is so.
      WaitingIcon().accessibilityHidden(true)
    } else if worktree.unreadCount > 0 {
      UnreadDot(count: worktree.unreadCount, failedCount: worktree.failedCount, language: language)
    } else if worktree.isAtWork || worktree.setupStatus == .running {
      LoadingIcon().accessibilityElement().accessibilityLabel(language.strings.common.running)
    } else if worktree.setupStatus == .failed {
      StatusDot(color: Flexoki.re)
    } else if worktree.stopped != nil {
      let label = language.strings.sidebar.stoppedTip
      PageIcon.clockPause.image(size: 14).foregroundStyle(Flexoki.tx2).help(label).accessibilityLabel(label)
    } else {
      Color.clear
    }
  }
}

/// What there is to say of the worktree in a word, that commands of the repository's run in it, and what git says of it.
private struct WorktreeNote: View {
  let state: WorktreeRowState
  let language: AppLanguage

  var body: some View {
    let s = language.strings.sidebar
    HStack(spacing: 6) {
      if let word = state.word { WordText(word: word, language: language) }
      if let runs = state.runs {
        let label = s.runs(names: runs.names.joined(separator: ", "))
        PageIcon.play.image(size: 12).foregroundStyle(Flexoki.cy).help(label).accessibilityLabel(label)
      }
      if let git = state.git {
        HStack(spacing: 4) {
          if git.ahead > 0 { Text("↑\(git.ahead)").help(s.commitsAhead(count: git.ahead)) }
          if git.behind > 0 { Text("↓\(git.behind)").help(s.commitsBehind(count: git.behind)) }
          if git.changedFiles > 0 {
            let changedLabel = s.changedFiles(count: git.changedFiles)
            Text("\(git.changedFiles)")
              .font(.system(size: 10))
              .padding(.horizontal, 4)
              .frame(minWidth: 16, minHeight: 16)
              .overlay { Capsule().strokeBorder(Flexoki.ui3) }
              .help(changedLabel)
              .accessibilityLabel(changedLabel)
          }
          // At the end, so that they line up from row to row.
          if let pullRequest = git.pullRequest {
            if pullRequest.checksFailed { ChecksFailedIcon(language: language) }
            PullRequestIcon(pullRequest: pullRequest, language: language)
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

/// A row has one at most (`WorktreeRowState.word`). Those of what git says are short, and have a tip.
private struct WordText: View {
  let word: WorktreeWord
  let language: AppLanguage

  var body: some View {
    let s = language.strings.sidebar
    switch word {
    case .approvals(let count): ApprovalsText(count: count, language: language)
    case .deleting: Text(s.deleting)
    case .settingUp: Text(s.settingUp)
    case .setupFailed: Text(s.setupFailed).foregroundStyle(Flexoki.reTx)
    case .stopped(let stopped): Text(stopped.text(in: language)).help(s.stoppedTip)
    case .standing(.conflicts): Text(s.conflicts).foregroundStyle(Flexoki.orTx).help(s.conflictsTip)
    case .standing(.changesRequested):
      Text(s.changesRequested).foregroundStyle(Flexoki.orTx).help(s.changesRequestedTip)
    case .standing(.mergeable): Text(s.mergeable).foregroundStyle(Flexoki.grTx).help(s.mergeableTip)
    case .standing(.removable): Text(s.removable).help(s.removableTip)
    case .project(.needsYou): Text(ProjectThreadStatus.needsYou.label(in: language)).foregroundStyle(Flexoki.yeTx)
    case .project(let status): Text(status.label(in: language))
    }
  }
}

/// Whether the worktree's pull request is open, a draft or merged, in the colors that GitHub has for it. Red is one that
/// was closed there, so failed checks have a mark of their own.
private struct PullRequestIcon: View {
  let pullRequest: WorktreeGitState.PullRequest
  let language: AppLanguage

  var body: some View {
    let (icon, color) = look
    let label = pullRequest.label(in: language)
    icon.image(size: 14)
      .foregroundStyle(color)
      .help(label)
      .accessibilityLabel(label)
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
  let language: AppLanguage

  var body: some View {
    let label = language.strings.sidebar.ciFailed
    PageIcon.close.image(size: 12).foregroundStyle(Flexoki.re).help(label).accessibilityLabel(label)
  }
}

private struct ApprovalsText: View {
  let count: Int
  let language: AppLanguage

  var body: some View {
    Text(language.strings.sidebar.waitingApproval(count: "\(count)"))
      .font(.system(size: 11))
      .monospacedDigit()
      .foregroundStyle(Flexoki.yeTx)
      .fixedSize()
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

/// Red once any of the unread has failed.
private struct UnreadDot: View {
  let count: Int
  let failedCount: Int
  let language: AppLanguage

  var body: some View {
    let s = language.strings.sidebar
    let label = failedCount > 0 ? s.failedCount(count: failedCount) : s.unreadCount(count: count)
    StatusDot(color: failedCount > 0 ? Flexoki.re : Flexoki.ye)
      .accessibilityElement().accessibilityLabel(label).help(label)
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
