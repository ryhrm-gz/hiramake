import HiramakeCore
import SwiftUI

/// The row of a repository, and under it, unless it is collapsed, those of its worktrees.
struct RepositoryGroup: View {
  @Environment(AppModel.self) private var app
  let state: SidebarState
  let repository: SidebarState.Repository

  var body: some View {
    VStack(spacing: 0) {
      RepositoryRow(state: state.row(of: repository))
      if !repository.collapsed {
        ForEach(repository.worktrees) {
          WorktreeRow(state: state.row(of: $0, git: app.frame.git[$0.path], runs: app.frame.runs[$0.path]))
        }
        .transition(.opacity)
      }
    }
    .padding(.bottom, 8)
    .clipped()
    .animation(.smooth(duration: 0.25), value: repository.collapsed)
  }
}

/// A press folds its worktrees away. The buttons at its end make a new one, and have what else can be done with it.
private struct RepositoryRow: View {
  @Environment(AppModel.self) private var app
  @Environment(Preferences.self) private var preferences
  let state: RepositoryRowState
  @State private var isRenaming = false
  @State private var isPickingIcon = false

  private var repository: SidebarState.Repository { state.repository }

  var body: some View {
    let s = preferences.language.strings
    HStack(spacing: 0) {
      HomeRow {
        app.frame.perform(.toggleRepository(cwd: repository.cwd, open: repository.collapsed))
      } content: {
        RepositoryIconView(icon: repository.icon, size: 20).foregroundStyle(Flexoki.tx2).accessibilityHidden(true)
        Text(repository.name).fontWeight(.medium).lineLimit(1).layoutPriority(1)
        if let disambiguator = repository.disambiguator {
          Text(disambiguator).font(.footnote).foregroundStyle(Flexoki.tx2).lineLimit(1)
        }
        if repository.collapsed { collapsedNote }
        Spacer(minLength: 0)
      }
      .accessibilityValue(repository.collapsed ? s.sidebar.collapsed : s.sidebar.expanded)
      Menu {
        actions
      } label: {
        IconLabel(icon: .dots, size: 20)
      }
      .accessibilityLabel(s.phone.actions)
      IconButton(label: s.sidebar.newWorktreeForRepository(name: repository.name), icon: .plus) {
        app.create(.createWorktree(repositoryCwd: repository.cwd))
      }
      .modifier(Pulsing(isOn: repository.creating))
      .disabled(!state.canCreate)
    }
    .contextMenu { actions }
    .renaming(
      isPresented: $isRenaming, title: s.sidebar.repositoryName, prompt: s.sidebar.repositoryNamePrompt,
      name: repository.name
    ) { if $0 != repository.name { app.frame.perform(.renameRepository(cwd: repository.cwd, name: $0)) } }
    .sheet(isPresented: $isPickingIcon) {
      RepositoryIconPicker(icon: repository.icon) {
        app.frame.perform(.pickRepositoryIcon(cwd: repository.cwd, icon: $0?.text))
      }
    }
  }

  @ViewBuilder private var actions: some View {
    let s = preferences.language.strings.sidebar
    Button(s.rename, icon: .pencil) { isRenaming = true }.disabled(!state.canRename)
    Button(s.changeIcon, icon: .photo) { isPickingIcon = true }.disabled(!state.canChangeIcon)
    Divider()
    Button(s.removeRepositoryEllipsis, icon: .trash, role: .destructive) {
      app.frame.perform(.removeRepository(cwd: repository.cwd))
    }
    .disabled(!state.canRemove)
  }

  /// What would be told in the rows that are folded away.
  @ViewBuilder private var collapsedNote: some View {
    if repository.approvalCount > 0 {
      WaitingIcon().accessibilityLabel(
        preferences.language.strings.sidebar.waitingApproval(count: "\(repository.approvalCount)"))
    } else if repository.unreadCount > 0 {
      UnreadDot(count: repository.unreadCount, failedCount: repository.failedCount)
    } else if repository.runningCount > 0 {
      LoadingIcon().accessibilityElement().accessibilityLabel(preferences.language.strings.common.running)
    }
  }
}

private struct WorktreeRow: View {
  @Environment(AppModel.self) private var app
  @Environment(Preferences.self) private var preferences
  let state: WorktreeRowState

  private var worktree: SidebarState.Worktree { state.worktree }

  var body: some View {
    let s = preferences.language.strings.sidebar
    HomeRow {
      app.open(path: worktree.path)
    } content: {
      WorktreeMark(worktree: worktree).frame(width: 20, height: 20)
      NameText(text: worktree.label, isNaming: worktree.naming)
        .foregroundStyle(worktree.unnamed ? Flexoki.tx2 : Flexoki.tx)
      if worktree.isRoot {
        PageIcon.star.image(size: 13).foregroundStyle(Flexoki.tx2).accessibilityLabel(s.mainWorktree)
      }
      Spacer(minLength: 0)
      WorktreeNote(state: state)
    }
    .contextMenu {
      Button(s.copyPath, icon: .copy) { UIPasteboard.general.string = worktree.path }
      if worktree.hasSetup {
        Button(s.runSetup, icon: .play) { app.frame.perform(.runSetup(path: worktree.path)) }
          .disabled(!state.isConnected || worktree.setupStatus == .running)
      }
      if !worktree.isRoot {
        Divider()
        Button(s.removeWorktreeEllipsis, icon: .trash, role: .destructive) {
          app.frame.perform(.removeWorktree(path: worktree.path))
        }
        .disabled(!state.canRemove)
      }
    }
  }
}

/// How the worktree is, first what asks something of the user. The place is kept without any, so that the names line up.
private struct WorktreeMark: View {
  @Environment(Preferences.self) private var preferences
  let worktree: SidebarState.Worktree

  var body: some View {
    let s = preferences.language.strings
    if worktree.approvalCount > 0 || worktree.projectStatus == .needsYou {
      // The note says how many, or that it is so.
      WaitingIcon().accessibilityHidden(true)
    } else if worktree.unreadCount > 0 {
      UnreadDot(count: worktree.unreadCount, failedCount: worktree.failedCount)
    } else if worktree.isAtWork || worktree.setupStatus == .running {
      LoadingIcon().accessibilityElement().accessibilityLabel(s.common.running)
    } else if worktree.setupStatus == .failed {
      StatusDot(color: Flexoki.re)
    } else if worktree.stopped != nil {
      PageIcon.clockPause.image(size: 16).foregroundStyle(Flexoki.tx2).accessibilityLabel(s.sidebar.stoppedTip)
    } else {
      Color.clear
    }
  }
}

/// What there is to say of the worktree in a word, that commands of the repository's run in it, and what git says of it.
private struct WorktreeNote: View {
  @Environment(Preferences.self) private var preferences
  let state: WorktreeRowState

  var body: some View {
    let language = preferences.language
    let s = language.strings.sidebar
    HStack(spacing: 6) {
      if let word = state.word { WordText(word: word) }
      if let runs = state.runs {
        PageIcon.play.image(size: 13).foregroundStyle(Flexoki.cy)
          .accessibilityLabel(s.runs(names: runs.names.joined(separator: ", ")))
      }
      if let git = state.git {
        if git.ahead > 0 { Text("↑\(git.ahead)").accessibilityLabel(s.commitsAhead(count: git.ahead)) }
        if git.behind > 0 { Text("↓\(git.behind)").accessibilityLabel(s.commitsBehind(count: git.behind)) }
        if git.changedFiles > 0 {
          Text("\(git.changedFiles)")
            .font(.caption2)
            .padding(.horizontal, 5)
            .frame(minWidth: 18, minHeight: 18)
            .overlay { Capsule().strokeBorder(Flexoki.ui3) }
            .accessibilityLabel(s.changedFiles(count: git.changedFiles))
        }
        if let pullRequest = git.pullRequest {
          if pullRequest.checksFailed {
            PageIcon.close.image(size: 13).foregroundStyle(Flexoki.re).accessibilityLabel(s.ciFailed)
          }
          let (icon, color) = Self.look(of: pullRequest)
          icon.image(size: 16).foregroundStyle(color).accessibilityLabel(pullRequest.label(in: language))
        }
      }
    }
    .font(.footnote)
    .monospacedDigit()
    .foregroundStyle(Flexoki.tx2)
    .fixedSize()
  }

  /// In the colors that GitHub has for it.
  private static func look(of pullRequest: WorktreeGitState.PullRequest) -> (PageIcon, Color) {
    switch pullRequest.state {
    case .open: (.gitPullRequest, Flexoki.gr)
    case .draft: (.gitPullRequestDraft, Flexoki.tx2)
    case .merged: (.gitMerge, Flexoki.pu)
    }
  }
}

/// A row has one at most (`WorktreeRowState.word`).
private struct WordText: View {
  @Environment(Preferences.self) private var preferences
  let word: WorktreeWord

  var body: some View {
    let language = preferences.language
    let s = language.strings.sidebar
    switch word {
    case .approvals(let count): Text(s.waitingApproval(count: "\(count)")).foregroundStyle(Flexoki.yeTx)
    case .deleting: Text(s.deleting)
    case .settingUp: Text(s.settingUp)
    case .setupFailed: Text(s.setupFailed).foregroundStyle(Flexoki.reTx)
    case .stopped(let stopped): Text(stopped.text(in: language)).accessibilityHint(s.stoppedTip)
    case .standing(.conflicts): Text(s.conflicts).foregroundStyle(Flexoki.orTx)
    case .standing(.changesRequested): Text(s.changesRequested).foregroundStyle(Flexoki.orTx)
    case .standing(.mergeable): Text(s.mergeable).foregroundStyle(Flexoki.grTx)
    case .standing(.removable): Text(s.removable)
    case .project(.needsYou): Text(ProjectThreadStatus.needsYou.label(in: language)).foregroundStyle(Flexoki.yeTx)
    case .project(let status): Text(status.label(in: language))
    }
  }
}
