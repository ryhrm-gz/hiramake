import HiramakeCore
import SwiftUI

/// What waits for the user, the projects, and the repositories with their worktrees.
struct HomeView: View {
  @Environment(AppModel.self) private var app
  @Environment(Preferences.self) private var preferences
  @State private var isInSettings = false
  @State private var browsing: FolderBrowser.Purpose?

  var body: some View {
    let s = preferences.language.strings
    let state = app.frame.sidebar
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          if state?.connected == false { Reconnecting() }
          if !app.waiting.isEmpty {
            HomeHeading(title: s.phone.waitingCount(count: app.waiting.count))
            ForEach(app.waiting) { WaitingRow(thread: $0) }
          }
          if let state {
            if !state.projects.isEmpty {
              HomeHeading(title: s.sidebar.projects)
              ForEach(state.projects) { ProjectRow(state: state.row(of: $0)) }
            }
            if !state.repositories.isEmpty {
              HomeHeading(title: s.sidebar.repositories)
              ForEach(state.repositories) { RepositoryGroup(state: state, repository: $0) }
            }
          }
        }
        .padding(.horizontal, 12)
        .padding(.bottom, 24)
      }
      .overlay {
        if let state, state.repositories.isEmpty, state.projects.isEmpty { NoRepositories(browsing: $browsing) }
      }
      .background(Flexoki.side.ignoresSafeArea())
      .navigationTitle(app.mac?.name ?? "")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarLeading) {
          Button(s.sidebar.settings, icon: .settings) { isInSettings = true }.labelStyle(.iconOnly)
        }
        ToolbarItem(placement: .topBarTrailing) { add(state) }
      }
    }
    .sheet(isPresented: $isInSettings) { SettingsView() }
    .sheet(item: $browsing) { FolderBrowser(purpose: $0) }
  }

  private func add(_ state: SidebarState?) -> some View {
    let s = preferences.language.strings
    return Menu {
      if state?.repositories.isEmpty == false {
        Button(s.sidebar.newProject, icon: .flag) { app.create(.createProject) }
        Divider()
      }
      Button(s.repository.create, icon: .folderPlus) { browsing = .createRepository }
      Button(s.repository.addExisting, icon: .folder) { browsing = .addRepository }
    } label: {
      Label(s.phone.add, icon: .plus)
    }
    .disabled(state?.connected != true)
  }
}

private struct HomeHeading: View {
  let title: String

  var body: some View {
    Text(title)
      .font(.footnote.weight(.medium))
      .foregroundStyle(Flexoki.tx2)
      .padding(.horizontal, 12)
      .padding(.top, 20)
      .padding(.bottom, 6)
      .accessibilityAddTraits(.isHeader)
  }
}

/// The Mac does not answer right now. What was there before stays to be read.
private struct Reconnecting: View {
  @Environment(AppModel.self) private var app
  @Environment(Preferences.self) private var preferences

  var body: some View {
    HStack(spacing: 10) {
      LoadingIcon()
      Text(preferences.language.strings.phone.connecting(name: app.mac?.name ?? "Mac"))
    }
    .font(.subheadline)
    .foregroundStyle(Flexoki.tx2)
    .frame(maxWidth: .infinity, minHeight: 44)
  }
}

private struct NoRepositories: View {
  @Environment(Preferences.self) private var preferences
  @Binding var browsing: FolderBrowser.Purpose?

  var body: some View {
    let s = preferences.language.strings
    VStack(spacing: 12) {
      Text(s.phone.noRepositories).foregroundStyle(Flexoki.tx2).padding(.bottom, 12)
      Button(s.repository.create) { browsing = .createRepository }.buttonStyle(WideButtonStyle())
      Button(s.repository.addExisting) { browsing = .addRepository }.buttonStyle(WideButtonStyle(isQuiet: true))
    }
    .padding(32)
  }
}

private struct WaitingRow: View {
  @Environment(AppModel.self) private var app
  let thread: NamedThread

  var body: some View {
    HomeRow {
      app.open(.thread(thread.id))
    } content: {
      WaitingIcon().frame(width: 20).accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(thread.title).lineLimit(1)
        Text(thread.place).font(.caption).foregroundStyle(Flexoki.tx2).lineLimit(1)
      }
      Spacer(minLength: 0)
    }
  }
}

/// A row that opens something, as high as a finger needs.
struct HomeRow<Content: View>: View {
  let action: () -> Void
  @ViewBuilder let content: Content

  var body: some View {
    Button(action: action) {
      HStack(spacing: 12) { content }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, minHeight: 46, alignment: .leading)
    }
    .buttonStyle(RowButtonStyle())
  }
}

/// The project's name, which opens the thread of its lead, and how it is.
private struct ProjectRow: View {
  @Environment(AppModel.self) private var app
  @Environment(Preferences.self) private var preferences
  let state: ProjectRowState
  @State private var isRenaming = false

  private var project: SidebarState.Project { state.project }

  var body: some View {
    let s = preferences.language.strings.sidebar
    HomeRow {
      app.open(path: project.path)
    } content: {
      PageIcon.flag.image(size: 18).foregroundStyle(Flexoki.tx2).frame(width: 20).accessibilityHidden(true)
      Text(project.name).lineLimit(1)
      Spacer(minLength: 0)
      note.font(.footnote).monospacedDigit().foregroundStyle(Flexoki.tx2).fixedSize()
    }
    .contextMenu {
      Section {
        if project.paused {
          Button(s.resumeProject, icon: .play) { app.frame.perform(.resumeProject(projectId: project.projectId)) }
        } else {
          Button(s.pauseProject, icon: .clockPause) { app.frame.perform(.pauseProject(projectId: project.projectId)) }
        }
        Button(s.renameProject, icon: .pencil) { isRenaming = true }
      }
      .disabled(!state.canChange)
      Button(s.deleteProject, icon: .trash, role: .destructive) {
        app.frame.perform(.deleteProject(projectId: project.projectId))
      }
      .disabled(!state.canDelete)
    }
    .renaming(isPresented: $isRenaming, title: s.projectName, name: project.name) { name in
      guard name != project.name, !name.allSatisfy(\.isWhitespace) else { return }
      app.frame.perform(.renameProject(projectId: project.projectId, name: name))
    }
  }

  /// First what asks something of the user, then that all is paused, and last that there is work under way.
  @ViewBuilder private var note: some View {
    let s = preferences.language.strings
    if project.deleting {
      Text(s.sidebar.deleting)
    } else if project.approvalCount > 0 {
      HStack(spacing: 6) {
        WaitingIcon().accessibilityHidden(true)
        Text(s.sidebar.needsYouCount(count: "\(project.approvalCount)")).foregroundStyle(Flexoki.yeTx)
      }
    } else if project.unreadCount > 0 {
      UnreadDot(count: project.unreadCount, failedCount: project.failedCount)
    } else if project.paused {
      Text(s.sidebar.projectPaused)
    } else if project.runningCount > 0 {
      LoadingIcon().accessibilityElement().accessibilityLabel(s.common.running)
    }
  }
}

/// Red once any of the unread has failed.
struct UnreadDot: View {
  @Environment(Preferences.self) private var preferences
  let count: Int
  let failedCount: Int

  var body: some View {
    let s = preferences.language.strings.sidebar
    StatusDot(color: failedCount > 0 ? Flexoki.re : Flexoki.ye)
      .accessibilityElement()
      .accessibilityLabel(failedCount > 0 ? s.failedCount(count: failedCount) : s.unreadCount(count: count))
  }
}

extension View {
  /// Asks for another name. A blank one is left to `onEnd`.
  func renaming(
    isPresented: Binding<Bool>, title: String, prompt: String = "", name: String, onEnd: @escaping (String) -> Void
  ) -> some View {
    modifier(Renaming(isPresented: isPresented, title: title, prompt: prompt, name: name, onEnd: onEnd))
  }
}

private struct Renaming: ViewModifier {
  @Environment(Preferences.self) private var preferences
  @Binding var isPresented: Bool
  let title: String
  let prompt: String
  let name: String
  let onEnd: (String) -> Void
  @State private var typed = ""

  func body(content: Content) -> some View {
    let s = preferences.language.strings.common
    content
      .onChange(of: isPresented) { if isPresented { typed = name } }
      .alert(title, isPresented: $isPresented) {
        TextField(prompt, text: $typed)
        Button(s.cancel, role: .cancel) {}
        Button(s.ok) { onEnd(typed) }
      }
  }
}
