import HiramakeCore
import SwiftUI

/// The projects, the repositories and their worktrees, of which the page shows the picked one. It looks as the page does,
/// in the colors and sizes of its theme, and not as the system's own lists.
struct SidebarView: View {
  let frame: WindowFrame
  let onOpenSettings: () -> Void
  let onOpenResources: () -> Void
  @Environment(Preferences.self) private var preferences
  @State private var collapsedSections: Set<String> = []

  var body: some View {
    let state = frame.sidebar
    let options = preferences.sidebarOptions
    VStack(spacing: 0) {
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          NewThreadRow(frame: frame, isActive: state?.isNewThread == true, isConnected: state?.connected == true)
            .padding(.bottom, 8)
          if let state, !state.projects.isEmpty || !state.repositories.isEmpty {
            ProjectsHeading(frame: frame, isConnected: state.connected)
            VStack(spacing: 1) {
              ForEach(state.projects) {
                ProjectRow(frame: frame, state: state.row(of: $0), language: preferences.language).equatable()
              }
            }
            .padding(.bottom, 12)
          }
          if let state, options.hasActiveFilters(in: state.repositories) {
            ActiveFilterStrip(repositories: state.repositories)
              .padding(.bottom, 8)
          }
          if options.groupBy == .repository {
            RepositoriesHeading(frame: frame, state: state)
            if let state, !state.repositories.isEmpty {
              let visibleRepos = options.filteredRepositories(from: state.repositories, threads: state.threads)
              if visibleRepos.isEmpty {
                NoMatchingThreads()
              } else {
                VStack(spacing: 1) {
                  ForEach(visibleRepos) { RepositoryGroup(frame: frame, state: state, repository: $0) }
                }
              }
            } else {
              NoRepositories(isConnected: state?.connected ?? false)
            }
          } else if let state {
            if state.repositories.isEmpty {
              NoRepositories(isConnected: state.connected)
            } else {
              let repoIcons = Dictionary(
                state.repositories.map { ($0.cwd, $0.icon) },
                uniquingKeysWith: { first, _ in first }
              )
              TimelineView(.everyMinute) { timeline in
                let sections = options.threadSections(
                  from: state.threads,
                  repositories: state.repositories,
                  now: timeline.date,
                  language: preferences.language
                )
                if sections.isEmpty {
                  NoMatchingThreads()
                } else {
                  VStack(alignment: .leading, spacing: 8) {
                    ForEach(sections) { section in
                      ThreadSectionView(
                        frame: frame,
                        state: state,
                        section: section,
                        repositoryIcons: repoIcons,
                        displayFields: options.displayFields,
                        isCollapsed: collapsedSections.contains(section.id),
                        now: timeline.date,
                        language: preferences.language,
                        onToggle: {
                          if collapsedSections.contains(section.id) {
                            collapsedSections.remove(section.id)
                          } else {
                            collapsedSections.insert(section.id)
                          }
                        }
                      )
                    }
                  }
                }
              }
            }
          } else {
            NoRepositories(isConnected: false)
          }
        }
        // Also while there is nothing in it as wide as the sidebar.
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
      }
      .scrollBounceBehavior(.basedOnSize)
      SidebarFooter(
        repositories: state?.repositories ?? [],
        onOpenSettings: onOpenSettings,
        onOpenResources: onOpenResources
      )
    }
    .foregroundStyle(Flexoki.tx)
    .background { Flexoki.side.ignoresSafeArea() }
  }
}

/// Top entry point for starting a thread regardless of how the sidebar below is grouped.
private struct NewThreadRow: View {
  @Environment(Preferences.self) private var preferences
  let frame: WindowFrame
  let isActive: Bool
  let isConnected: Bool
  @State private var isHovered = false

  var body: some View {
    let s = preferences.language.strings.sidebar
    SidebarRow(isActive: isActive, isLit: isHovered, action: { frame.perform(.newSidebarThread) }) {
      PageIcon.squarePlus.image(size: 15)
        .foregroundStyle(Flexoki.tx2)
        .accessibilityHidden(true)
      Text(s.newThread).truncationMode(.tail)
      Spacer(minLength: 0)
    }
    .disabled(!isConnected)
    .opacity(isConnected ? 1 : 0.5)
    .accessibilityAddTraits(isActive ? .isSelected : [])
    .onHover { isHovered = $0 }
    .help(s.newThread)
  }
}

/// Compact chips for active filters so filtered-out threads are never a surprise.
private struct ActiveFilterStrip: View {
  @Environment(Preferences.self) private var preferences
  let repositories: [SidebarState.Repository]

  var body: some View {
    let lang = preferences.language
    let s = lang.strings.sidebar
    let opts = preferences.sidebarOptions
    ScrollView(.horizontal) {
      HStack(spacing: 4) {
        ForEach(SidebarThreadStatus.allCases.filter { opts.filterStatuses.contains($0) }) { status in
          FilterChip(
            label: status.label(in: lang),
            isAttention: status == .needsYou
          ) {
            preferences.sidebarOptions.toggle(status)
          }
        }
        ForEach(repositories.filter { opts.filterRepositories.contains($0.cwd) }) { repo in
          FilterChip(label: repo.name) {
            preferences.sidebarOptions.toggleRepository(repo.cwd)
          }
        }
        ForEach(ProviderKind.allCases.filter { opts.filterProviders.contains($0) }, id: \.self) { provider in
          FilterChip(label: provider.label) {
            preferences.sidebarOptions.toggle(provider)
          }
        }
        if opts.isArchivedFilterEffective {
          FilterChip(label: s.archivedTag) {
            preferences.sidebarOptions.showArchived = false
          }
        }
        Button {
          preferences.sidebarOptions.clearFilters()
        } label: {
          Text(s.clearFilters)
            .font(.system(size: 11))
            .foregroundStyle(Flexoki.tx2)
            .padding(.horizontal, 4)
            .padding(.vertical, 2)
        }
        .buttonStyle(.plain)
      }
      .padding(.horizontal, 6)
    }
    .scrollIndicators(.never)
  }
}

private struct FilterChip: View {
  let label: String
  var isAttention = false
  let onRemove: () -> Void

  var body: some View {
    Button(action: onRemove) {
      HStack(spacing: 3) {
        Text(label).lineLimit(1)
        PageIcon.close.image(size: 9).opacity(0.75)
      }
      .font(.system(size: 11, weight: .medium))
      .foregroundStyle(isAttention ? Flexoki.yeTx : Flexoki.cyTx)
      .padding(.horizontal, 6)
      .padding(.vertical, 2)
      .background(isAttention ? Flexoki.yeBg : Flexoki.cyBg, in: .rect(cornerRadius: 5))
      .overlay { RoundedRectangle(cornerRadius: 5).strokeBorder(isAttention ? Flexoki.yeUi : Flexoki.cyUi) }
    }
    .buttonStyle(.plain)
  }
}

private struct NoMatchingThreads: View {
  @Environment(Preferences.self) private var preferences

  var body: some View {
    Text(preferences.language.strings.sidebar.noMatchingThreads)
      .font(.system(size: 12))
      .foregroundStyle(Flexoki.tx2)
      .padding(.vertical, 6)
      .padding(.horizontal, 10)
  }
}

private struct ThreadSectionView: View {
  let frame: WindowFrame
  let state: SidebarState
  let section: SidebarThreadSection
  let repositoryIcons: [String: String?]
  let displayFields: Set<SidebarDisplayField>
  let isCollapsed: Bool
  let now: Date
  let language: AppLanguage
  let onToggle: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      Button(action: onToggle) {
        HStack(spacing: 4) {
          PageIcon.chevronRight.image(size: 11)
            .rotationEffect(.degrees(isCollapsed ? 0 : 90))
            .foregroundStyle(section.isAttention ? Flexoki.yeTx : Flexoki.tx2)
          Text(section.title)
            .font(.system(size: 11.5, weight: .medium))
            .foregroundStyle(section.isAttention ? Flexoki.yeTx : Flexoki.tx2)
          Spacer(minLength: 0)
          Text("\(section.threads.count)")
            .font(.system(size: 11))
            .monospacedDigit()
            .foregroundStyle(Flexoki.tx2)
        }
        .padding(.horizontal, 8)
        .frame(height: 26)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)

      if !isCollapsed {
        ForEach(section.threads) { thread in
          SidebarThreadRow(
            frame: frame,
            state: state.row(
              of: thread,
              repositoryIcon: repositoryIcons[thread.repositoryCwd] ?? nil,
              git: frame.git[thread.worktreePath],
              displayFields: displayFields
            ),
            now: now,
            language: language
          ).equatable()
        }
      }
    }
  }
}

private struct SidebarThreadRow: View, @MainActor Equatable {
  let frame: WindowFrame
  let state: ThreadRowState
  let now: Date
  let language: AppLanguage
  @State private var isHovered = false
  @State private var menu = ListMenu()

  static func == (a: Self, b: Self) -> Bool {
    a.frame === b.frame && a.state == b.state && a.language == b.language
      && (!a.state.displayFields.contains(.updatedAt) || Int(a.now.timeIntervalSince1970 / 60) == Int(b.now.timeIntervalSince1970 / 60))
  }

  private var thread: SidebarState.Thread { state.thread }

  var body: some View {
    let displayFields = state.displayFields
    let showRepo = displayFields.contains(.repository)
    let showBranch = displayFields.contains(.branch)
    let showProject = displayFields.contains(.project) && thread.projectName != nil
    let showPR = displayFields.contains(.pullRequest) && state.git?.pullRequest != nil
    let hasMeta = showRepo || showBranch || showProject || showPR
    let fill: Color = state.isActive ? Flexoki.side3 : (isHovered || menu.popup.isOpen) ? Flexoki.side2 : .clear

    Button {
      frame.perform(.selectThread(threadId: thread.threadId))
    } label: {
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 8) {
          ThreadRowMark(thread: thread, language: language).frame(width: 14, height: 14)
          NameText(text: thread.title, isNaming: thread.naming, color: thread.archived ? Flexoki.tx2 : Flexoki.tx)
            .font(.system(size: 12.5, weight: state.isActive || thread.status == .needsYou ? .medium : .regular))
            .lineLimit(1)
          Spacer(minLength: 4)
          ThreadRowTrailing(thread: thread, showUpdatedAt: displayFields.contains(.updatedAt), now: now, language: language)
        }
        if hasMeta {
          HStack(spacing: 5) {
            if showRepo {
              HStack(spacing: 3) {
                RepositoryIconView(icon: state.repositoryIcon).scaleEffect(0.72).frame(width: 11, height: 11)
                Text(thread.repositoryName).lineLimit(1)
              }
            }
            if showRepo && showBranch {
              Text("/").foregroundStyle(Flexoki.tx3)
            }
            if showBranch {
              Text(thread.worktreeLabel).lineLimit(1).truncationMode(.tail)
            }
            if showProject, let projectName = thread.projectName {
              HStack(spacing: 2) {
                PageIcon.flag.image(size: 10)
                Text(projectName).lineLimit(1)
              }
              .padding(.horizontal, 4)
              .padding(.vertical, 1)
              .background(Flexoki.side2, in: .rect(cornerRadius: 4))
            }
            Spacer(minLength: 0)
            if showPR, let pr = state.git?.pullRequest {
              HStack(spacing: 3) {
                if pr.checksFailed { ChecksFailedIcon(language: language) }
                PullRequestIcon(pullRequest: pr, language: language)
              }
            }
          }
          .font(.system(size: 11))
          .foregroundStyle(Flexoki.tx2)
          .padding(.leading, 22)
        }
      }
      .padding(.horizontal, 10)
      .padding(.vertical, 6)
      .frame(maxWidth: .infinity, minHeight: hasMeta ? 42 : 30, alignment: .leading)
      .background(fill, in: .rect(cornerRadius: 8))
      .contentShape(.rect)
    }
    .buttonStyle(SidebarRowStyle())
    .accessibilityAddTraits(state.isActive ? .isSelected : [])
    .onHover { isHovered = $0 }
    .help("\(thread.title)\n\(thread.repositoryName) · \(thread.worktreeLabel)")
    .contextMenu(menu, actions)
  }

  private var actions: [[MenuAction]] {
    let s = language.strings.sidebar
    if thread.archived { return [] }
    return [
      [
        MenuAction(s.openInEditor, icon: .code, isEnabled: state.isConnected) {
          frame.perform(.openInEditor(path: thread.worktreePath))
        },
        MenuAction(s.openInTerminal, icon: .terminal, isEnabled: state.isConnected) {
          frame.perform(.openInTerminal(path: thread.worktreePath))
        },
        MenuAction(s.copyPath, icon: .copy) { frame.perform(.copyPath(thread.worktreePath)) },
      ]
    ]
  }
}

private struct ThreadRowMark: View {
  let thread: SidebarState.Thread
  let language: AppLanguage

  var body: some View {
    switch thread.status {
    case .needsYou:
      WaitingIcon().accessibilityHidden(true)
    case .running:
      LoadingIcon().accessibilityElement().accessibilityLabel(language.strings.common.running)
    case .unread:
      UnreadDot(count: 1, failedCount: thread.failed ? 1 : 0, language: language)
    case .paused:
      let label = language.strings.sidebar.stoppedTip
      PageIcon.clockPause.image(size: 13).foregroundStyle(Flexoki.tx2).help(label).accessibilityLabel(label)
    case .review, .idle:
      Color.clear
    }
  }
}

private struct ThreadRowTrailing: View {
  let thread: SidebarState.Thread
  let showUpdatedAt: Bool
  let now: Date
  let language: AppLanguage

  var body: some View {
    Group {
      if thread.approvalCount > 0 {
        ApprovalsText(count: thread.approvalCount, language: language)
      } else if thread.projectStatus == .needsYou {
        Text(ProjectThreadStatus.needsYou.label(in: language)).foregroundStyle(Flexoki.yeTx)
      } else if let stopped = thread.stopped {
        Text(stopped.text(in: language)).foregroundStyle(Flexoki.tx2)
      } else if thread.projectStatus == .review {
        Text(ProjectThreadStatus.review.label(in: language)).foregroundStyle(Flexoki.tx2)
      } else if showUpdatedAt {
        Text(thread.activity(at: now, in: language)).foregroundStyle(Flexoki.tx2)
      }
    }
    .font(.system(size: 11))
    .monospacedDigit()
    .fixedSize()
  }
}

/// Its button opens the dialog for another one.
private struct ProjectsHeading: View {
  @Environment(Preferences.self) private var preferences
  let frame: WindowFrame
  let isConnected: Bool

  var body: some View {
    let s = preferences.language.strings.sidebar
    SidebarHeading(title: s.projects) {
      SidebarIconButton(label: s.newProject, icon: .plus, size: 18) {
        frame.perform(.createProject)
      }
      .help(s.newProject)
      .disabled(!isConnected)
    }
  }
}

/// Its button opens a menu of the ways to add a repository.
private struct RepositoriesHeading: View {
  @Environment(Preferences.self) private var preferences
  let frame: WindowFrame
  let state: SidebarState?
  @State private var menu = ListMenu()
  @State private var isButtonHovered = false

  var body: some View {
    let s = preferences.language.strings.sidebar
    let isAdding = state?.addingRepository == true
    SidebarHeading(title: s.repositories, keepsButton: menu.popup.isOpen) {
      // The keys and VoiceOver press this one, the pointer what lies over it.
      SidebarIconButton(
        label: s.addRepository, icon: .plus, size: 18, isLit: isButtonHovered || menu.popup.isOpen
      ) {
        menu.toggle(actions)
      }
      .opens(menu, actions)
      // The button itself does not get to know of a pointer over what lies on it.
      .onHover { isButtonHovered = $0 }
      .help(isAdding ? s.addingRepository : s.addRepository)
      .disabled(isAdding || state?.connected != true)
    }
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

/// The title of a part of the list, and at its end, while the pointer is on the heading, the button that adds to it.
private struct SidebarHeading<AddButton: View>: View {
  let title: String
  /// Shows the button also without the pointer, as while its menu is open.
  var keepsButton = false
  @ViewBuilder let button: AddButton
  @State private var isHovered = false
  @Environment(\.accessibilityVoiceOverEnabled) private var isVoiceOverOn

  var body: some View {
    HStack(spacing: 0) {
      Text(title)
        .font(.system(size: 12))
        .foregroundStyle(Flexoki.tx2)
        .accessibilityAddTraits(.isHeader)
        .padding(.horizontal, 10)
        .frame(height: 32)
      Spacer(minLength: 0)
      // VoiceOver has no pointer, and passes over what is clear.
      button.opacity(isHovered || keepsButton || isVoiceOverOn ? 1 : 0)
    }
    // In line with the button of a repository's row.
    .padding(.trailing, 4)
    .contentShape(.rect)
    .onHover { isHovered = $0 }
  }
}

/// Stays below the list while it scrolls: settings, resources, and the view/filter options menu.
private struct SidebarFooter: View {
  @Environment(Preferences.self) private var preferences
  let repositories: [SidebarState.Repository]
  let onOpenSettings: () -> Void
  let onOpenResources: () -> Void
  @State private var viewMenu = SidebarViewMenu()
  @State private var isFilterHovered = false

  var body: some View {
    let s = preferences.language.strings.sidebar
    let hasFilters = preferences.sidebarOptions.hasActiveFilters(in: repositories)
    HStack(spacing: 4) {
      SidebarIconButton(label: s.settings, icon: .settings, isRound: true, action: onOpenSettings).help(s.settings)
      SidebarIconButton(label: s.resources, icon: .pulse, isRound: true, action: onOpenResources).help(s.resources)
      Spacer()
      SidebarIconButton(
        label: s.viewOptions,
        icon: .filter,
        isRound: true,
        isLit: isFilterHovered || viewMenu.popup.isOpen || hasFilters,
        action: toggleMenu
      )
      .overlay(alignment: .topTrailing) {
        if hasFilters {
          Circle()
            .fill(Flexoki.cy)
            .frame(width: 6, height: 6)
            .offset(x: -3, y: 3)
            .allowsHitTesting(false)
        }
      }
      .overlay { PopupAnchor(popup: viewMenu.popup) { toggleMenu() }.accessibilityHidden(true) }
      .onHover { isFilterHovered = $0 }
      .onChange(of: repositories) {
        viewMenu.update(preferences: preferences, repositories: repositories)
      }
      .onChange(of: preferences.sidebarOptions) {
        viewMenu.update(preferences: preferences, repositories: repositories)
      }
      .onChange(of: preferences.language) {
        viewMenu.update(preferences: preferences, repositories: repositories)
      }
      .onDisappear { viewMenu.popup.close() }
      .help(s.viewOptions)
    }
    // The icons are in line with those of the rows.
    .padding(.horizontal, 12)
    .padding(.vertical, 8)
  }

  private func toggleMenu() {
    viewMenu.toggle(preferences: preferences, repositories: repositories)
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

/// The row of a repository, and under it, unless it is collapsed, those of its worktrees.
private struct RepositoryGroup: View {
  @Environment(Preferences.self) private var preferences
  let frame: WindowFrame
  let state: SidebarState
  let repository: SidebarState.Repository
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    let language = preferences.language
    VStack(spacing: 0) {
      RepositoryRow(frame: frame, state: state.row(of: repository), language: language).equatable()
      Folding(isOpen: !repository.collapsed) {
        VStack(spacing: 1) {
          ForEach(repository.worktrees) {
            WorktreeRow(
              frame: frame, state: state.row(of: $0, git: frame.git[$0.path], runs: frame.runs[$0.path]),
              language: language
            ).equatable()
          }
        }
        .padding(.top, 1)
        // Sets them off from the next repository. Folded ones are as close together as any rows.
        .padding(.bottom, 11)
      }
    }
    .animation(reduceMotion ? nil : .smooth(duration: 0.3), value: repository.collapsed)
  }
}

/// Uncovers its content from the top, and has none while it is closed. Its height is worked out anew in each frame, so
/// what is below moves along with its edge.
@Animatable
private struct Folding<Content: View>: View {
  /// From 0, closed, to 1.
  private var openness: Double
  @AnimatableIgnored private let isOpen: Bool
  @AnimatableIgnored private let content: Content

  init(isOpen: Bool, @ViewBuilder content: () -> Content) {
    openness = isOpen ? 1 : 0
    self.isOpen = isOpen
    self.content = content()
  }

  var body: some View {
    // Made before it starts to open, or the first frames would be lost to that.
    if isOpen || openness > 0 {
      FoldingLayout(openness: openness) { content }
        .clipped()
        .opacity(openness)
        // It comes and goes without a height, so there is nothing to fade besides.
        .transition(.identity)
    }
  }
}

private struct FoldingLayout: Layout {
  let openness: Double

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let size = contentSize(subviews, width: proposal.width)
    return CGSize(width: size.width, height: size.height * openness)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let size = contentSize(subviews, width: bounds.width)
    for subview in subviews { subview.place(at: bounds.origin, proposal: ProposedViewSize(size)) }
  }

  /// All of it, however far it is open.
  private func contentSize(_ subviews: Subviews, width: CGFloat?) -> CGSize {
    subviews.first?.sizeThatFits(ProposedViewSize(width: width, height: nil)) ?? .zero
  }
}

/// The project's name, which opens the thread of its lead, and how it is.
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
    return SidebarRow(isActive: state.isActive, isLit: isHovered || menu.popup.isOpen, action: select) {
      PageIcon.flag.image()
        .foregroundStyle(Flexoki.tx2)
        .accessibilityHidden(true)
      Text(project.name).truncationMode(.tail).layoutPriority(1)
      Spacer(minLength: 0)
      ProjectNote(project: project, language: language)
    }
    .accessibilityAddTraits(state.isActive ? .isSelected : [])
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

  private func select() { frame.perform(.selectWorktree(path: project.path)) }
}

/// How the lead and its threads are: first what asks something of the user, then that all is paused, and last that there
/// is work under way.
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
      RepositoryIconPicker(icon: repository.icon, language: language) {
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
          PageIcon.home.image(size: 12)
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
  /// Also without the pointer on the button itself, as while the menu it opens is there.
  var isLit = false
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      icon.image(size: size).modifier(Pulsing(isOn: isPulsing))
    }
    .buttonStyle(IconButtonStyle(isRound: isRound, isLit: isLit))
    .accessibilityLabel(label)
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
