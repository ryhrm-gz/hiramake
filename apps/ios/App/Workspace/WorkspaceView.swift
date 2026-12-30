import HiramakeCore
import SwiftUI

/// A worktree or a project: its page, below a bar with its tabs and what can be done in it.
struct WorkspaceView: View {
  @Environment(AppModel.self) private var app

  var body: some View {
    VStack(spacing: 0) {
      WorkspaceBar()
      ZStack {
        PageHost(page: app.page)
        ComposerLayer(composers: app.composers)
        PagePopovers()
      }
    }
    .background(Flexoki.bg.ignoresSafeArea())
    .modifier(CommentSheet())
  }
}

private struct PageHost: UIViewRepresentable {
  let page: Page

  func makeUIView(context: Context) -> PageWebView { page.view }

  func updateUIView(_ view: PageWebView, context: Context) {}
}

/// Back, the shown tab, and at the end what git can do and what else can be opened.
private struct WorkspaceBar: View {
  @Environment(AppModel.self) private var app
  @Environment(Preferences.self) private var preferences
  @State private var isShowingTabs = false

  var body: some View {
    let s = preferences.language.strings
    HStack(spacing: 0) {
      IconButton(label: s.settings.back, icon: .chevronLeft) { app.isWorkspaceOpen = false }
      if let pane = app.frame.focusedPane {
        Button { isShowingTabs = true } label: { ShownTab(state: pane.state, place: place) }
          .accessibilityHint(s.phone.tabs)
        Spacer(minLength: 4)
        if let git = app.frame.gitButton { GitMenu(state: git) { app.frame.perform(.pickGitOperation($0)) } }
        AddMenu(pane: pane)
      } else {
        Spacer()
      }
    }
    .buttonStyle(.plain)
    .padding(.horizontal, 4)
    .frame(height: 52)
    .overlay(alignment: .bottom) { Flexoki.ui.frame(height: 1) }
    .sheet(isPresented: $isShowingTabs) { TabsSheet() }
  }

  /// What the worktree or the project is called, with the repository of the one.
  private var place: String {
    guard let sidebar = app.frame.sidebar, let path = sidebar.activePath else { return "" }
    if let project = sidebar.projects.first(where: { $0.path == path }) { return project.name }
    for repository in sidebar.repositories {
      if let worktree = repository.worktrees.first(where: { $0.path == path }) {
        return "\(repository.name) · \(worktree.label)"
      }
    }
    return ""
  }
}

private struct ShownTab: View {
  let state: PaneState
  let place: String

  var body: some View {
    let tab = state.tabs.first { $0.key == state.activeKey }
    // One that is behind the shown one may want the user.
    let others = state.tabs.filter { $0.key != state.activeKey }
    HStack(spacing: 8) {
      VStack(alignment: .leading, spacing: 1) {
        HStack(spacing: 4) {
          NameText(text: tab?.title ?? "", isNaming: tab?.naming == true).font(.subheadline.weight(.semibold))
          PageIcon.chevronDown.image(size: 14).foregroundStyle(Flexoki.tx2).accessibilityHidden(true)
        }
        Text(place).font(.caption).foregroundStyle(Flexoki.tx2).lineLimit(1)
      }
      if let waiting = others.first(where: { $0.approvals > 0 }) ?? others.first(where: \.unread) { TabMark(tab: waiting) }
    }
    .frame(minHeight: 48)
    .contentShape(.rect)
  }
}

/// How a tab's thread is, if there is anything to tell.
struct TabMark: View {
  @Environment(Preferences.self) private var preferences
  let tab: PaneState.Tab

  var body: some View {
    let s = preferences.language.strings
    if tab.approvals > 0 {
      WaitingIcon().accessibilityLabel(s.sidebar.waitingApproval(count: "\(tab.approvals)"))
    } else if tab.unread {
      UnreadDot(count: 1, failedCount: tab.failed ? 1 : 0)
    } else if tab.running {
      LoadingIcon().accessibilityElement().accessibilityLabel(s.common.running)
    }
  }
}

/// All that git can do in the worktree, first the next thing.
private struct GitMenu: View {
  @Environment(Preferences.self) private var preferences
  let state: GitButtonState
  let onPick: (String) -> Void

  var body: some View {
    let hasConflicts = state.main.value == "resolveConflicts" && !state.running
    Menu {
      item(state.main).disabled(state.running)
      if !state.others.isEmpty {
        Divider()
        ForEach(state.others) { item($0) }
      }
    } label: {
      Group {
        if state.running {
          LoadingIcon(size: 20)
        } else {
          gitIcon(state.main.value).image(size: 20).foregroundStyle(hasConflicts ? Flexoki.orTx : Flexoki.tx)
        }
      }
      .frame(width: 44, height: 44)
      .contentShape(.rect)
    }
    .accessibilityLabel(preferences.language.strings.git.actions)
    .accessibilityValue(state.main.label)
  }

  private func item(_ item: GitButtonState.Item) -> some View {
    Button {
      onPick(item.value)
    } label: {
      Label { Text(item.label) } icon: { Image(uiImage: gitIcon(item.value).uiImage) }
      if let note = item.note { Text(note) }
    }
  }
}

/// The icon of an operation, by the value that the page has for it (`gitOperations.ts`), as in the Mac's app.
private func gitIcon(_ value: String) -> PageIcon {
  switch value {
  case "commit": .gitCommit
  case "commitAndPush": .cloudUpload
  case "push": .arrowUp
  case "createPullRequest", "openPullRequest": .gitPullRequest
  case "mergeFromBase": .arrowDown
  case "mergeIntoBase", "mergePullRequest": .gitMerge
  case "resolveConflicts", "fixChecks": .wand
  case "addressReview": .message
  case "removeWorktree": .trash
  default: .gitCommit
  }
}

/// A new thread, the worktree's tools and its run commands.
private struct AddMenu: View {
  @Environment(AppModel.self) private var app
  @Environment(Preferences.self) private var preferences
  let pane: WindowFrame.Pane

  var body: some View {
    let language = preferences.language
    let s = language.strings
    let frame = app.frame
    Menu {
      if !pane.state.project {
        Button(s.common.newThread, icon: .message) { frame.perform(.newThread(pane: pane.id)) }
        if pane.state.canReplaceThread {
          Button(s.shortcuts.replaceThread, icon: .pencil) { frame.perform(.replaceThread(pane: pane.id)) }
        }
      }
      Section {
        ForEach(pane.state.toolKinds, id: \.self) { kind in
          Button(kind.title(in: language), icon: kind.icon) { frame.perform(.pickTool(pane: pane.id, kind)) }
        }
      }
      if let runs = frame.toolbarButtons?.runs, !runs.isEmpty {
        Section(s.settings.repositoriesRunCommands) {
          ForEach(runs, id: \.runId) { run in
            Button(run.name, icon: run.running ? .stop : .play) { frame.perform(.toggleRun(id: run.runId)) }
              .accessibilityHint(run.running ? s.common.stop : s.common.run)
          }
        }
      }
    } label: {
      IconLabel(icon: .plus)
    }
    .menuOrder(.fixed)
    .accessibilityLabel(s.phone.openTool)
  }
}

extension ToolKind {
  var icon: PageIcon {
    switch self {
    case .changes: .fileDiff
    case .pullRequest: .gitPullRequest
    case .files: .folder
    case .history: .history
    case .run: .play
    case .terminal: .terminal
    case .projectThreads: .listCheck
    case .projectMemos: .note
    case .projectSettings: .settings
    }
  }
}

extension FileKind {
  var icon: PageIcon {
    switch self {
    case .code: .code
    case .data: .braces
    case .image: .photo
    case .lock: .lock
    case .settings: .settings
    case .text: .file
    }
  }
}
