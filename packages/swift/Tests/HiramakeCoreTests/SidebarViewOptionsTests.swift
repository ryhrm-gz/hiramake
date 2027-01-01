import Foundation
import Testing

@testable import HiramakeCore

private func makeRepo(
  cwd: String = "/code/app",
  name: String = "app",
  icon: String? = nil,
  worktrees: [String] = []
) -> SidebarState.Repository {
  let wtItems = ([cwd] + worktrees).enumerated().map { idx, path in
    SidebarState.Worktree(
      path: path, label: idx == 0 ? "main" : URL(fileURLWithPath: path).lastPathComponent,
      unnamed: false, naming: false, isRoot: idx == 0,
      runningCount: 0, approvalCount: 0, unreadCount: 0, failedCount: 0,
      stopped: nil, hasSetup: false, setupStatus: nil, deleting: false, projectStatus: nil)
  }
  return SidebarState.Repository(
    cwd: cwd, name: name, disambiguator: nil, icon: icon,
    collapsed: false, creating: false, runningCount: 0, approvalCount: 0, unreadCount: 0, failedCount: 0,
    worktrees: wtItems)
}

private func makeThread(
  id: String,
  repo: String = "/code/app",
  repoName: String = "app",
  worktree: String = "/wt/a",
  provider: ProviderKind = .claude,
  running: Bool = false,
  approvals: Int = 0,
  unread: Bool = false,
  failed: Bool = false,
  stopped: Bool = false,
  projectStatus: ProjectThreadStatus? = nil,
  minutesAgo: Double = 0,
  now: Date = Date(timeIntervalSince1970: 1_750_000_000),
  archived: Bool = false
) -> SidebarState.Thread {
  SidebarState.Thread(
    threadId: id,
    title: "Thread \(id)",
    repositoryCwd: repo,
    repositoryName: repoName,
    worktreePath: worktree,
    worktreeLabel: "wt-\(id)",
    projectStatus: projectStatus,
    provider: provider,
    running: running,
    approvalCount: approvals,
    unread: unread,
    failed: failed,
    stopped: stopped ? SidebarState.Worktree.Stopped(resumesAt: nil) : nil,
    lastActiveAt: now.addingTimeInterval(-minutesAgo * 60),
    archived: archived
  )
}

@Test func threadStatusFollowsPriorityOrder() {
  #expect(makeThread(id: "1", running: true, approvals: 1, unread: true).status == .needsYou)
  #expect(makeThread(id: "2", projectStatus: .needsYou).status == .needsYou)
  #expect(makeThread(id: "3", projectStatus: .review).status == .needsYou)
  #expect(makeThread(id: "4", running: true, unread: true, failed: true).status == .running)
  #expect(makeThread(id: "5", failed: true, projectStatus: .working).status == .running)
  #expect(makeThread(id: "6", unread: true, failed: true).status == .error)
  #expect(makeThread(id: "7", failed: true).status == .error)
  #expect(makeThread(id: "8", failed: true, projectStatus: .needsYou).status == .error)
  #expect(makeThread(id: "9", unread: true).status == .unread)
  #expect(makeThread(id: "10", stopped: true).status == .waiting)
  #expect(makeThread(id: "11", projectStatus: .waiting).status == .waiting)
  #expect(makeThread(id: "12", projectStatus: .proposed).status == .waiting)
  #expect(makeThread(id: "13", projectStatus: .completed).status == .done)
  #expect(makeThread(id: "14").status == .done)
}

@Test func groupsByStatusAndRespectsFilters() {
  let repos = [makeRepo(cwd: "/code/app", worktrees: ["/wt/a"])]
  let threads = [
    makeThread(id: "done", minutesAgo: 1),
    makeThread(id: "wait", approvals: 1, minutesAgo: 5),
    makeThread(id: "err", failed: true, minutesAgo: 6),
    makeThread(id: "run", provider: .antigravity, running: true, minutesAgo: 3),
    makeThread(id: "unread", unread: true, minutesAgo: 2),
    makeThread(id: "review", projectStatus: .review, minutesAgo: 4),
    makeThread(id: "paused", stopped: true, minutesAgo: 7),
    makeThread(id: "arch", minutesAgo: 10, archived: true),
  ]

  var options = SidebarViewOptions(groupBy: .status)
  let sections = options.threadSections(from: threads, repositories: repos, language: .ja)
  #expect(
    sections.map(\.id) == [
      "status:needsYou", "status:error", "status:running", "status:unread", "status:waiting", "status:done",
    ])
  #expect(sections.map(\.title) == ["対応待ち", "エラー", "実行中", "未読", "待機中", "完了"])
  #expect(sections.map(\.tone) == [.attention, .error, .normal, .normal, .normal, .normal])
  #expect(sections.flatMap(\.threads).map(\.threadId) == ["review", "wait", "err", "run", "unread", "paused", "done"])

  options.filterStatuses = [.needsYou, .running]
  #expect(options.filteredThreads(from: threads, repositories: repos).map(\.threadId) == ["run", "review", "wait"])

  options.threadSort = .status
  #expect(options.filteredThreads(from: threads, repositories: repos).map(\.threadId) == ["review", "wait", "run"])

  options.filterProviders = [.antigravity]
  #expect(options.filteredThreads(from: threads, repositories: repos).map(\.threadId) == ["run"])

  options.clearFilters()
  options.showArchived = true
  #expect(options.filteredThreads(from: threads, repositories: repos).map(\.threadId).contains("arch"))
}

@Test func staleRemovedRepositoryFilterDoesNotStrandTheList() {
  let repos = [makeRepo(cwd: "/code/app", worktrees: ["/wt/a"])]
  let threads = [makeThread(id: "t1", repo: "/code/app")]

  var options = SidebarViewOptions(groupBy: .none)
  options.filterRepositories = ["/code/removed"]

  #expect(options.effectiveFilterRepositories(in: repos).isEmpty)
  #expect(!options.hasActiveFilters(in: repos))
  #expect(options.filteredThreads(from: threads, repositories: repos).map(\.threadId) == ["t1"])
  #expect(options.filteredRepositories(from: repos, threads: threads).map(\.cwd) == ["/code/app"])
}

@Test func archivedThreadsNeverMatchRootWorktreeInRepositoryGrouping() {
  let repos = [makeRepo(cwd: "/code/app", worktrees: ["/wt/a"])]
  // Archived thread falls back to repo root as its worktreePath.
  let threads = [
    makeThread(id: "arch", repo: "/code/app", worktree: "/code/app", provider: .antigravity, archived: true),
    makeThread(id: "active", repo: "/code/app", worktree: "/wt/a", provider: .claude, archived: false),
  ]

  var options = SidebarViewOptions(groupBy: .repository)
  options.showArchived = true
  #expect(!options.isArchivedFilterEffective)
  #expect(!options.hasActiveFilters(in: repos))

  options.filterProviders = [.antigravity]
  #expect(options.filteredRepositories(from: repos, threads: threads).isEmpty)
}

@Test func groupsByUpdatedCalendarBuckets() {
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = TimeZone(secondsFromGMT: 0)!
  let now = Date(timeIntervalSince1970: 1_750_000_000) // 2025-06-15 15:06:40 UTC
  let repos = [makeRepo(cwd: "/code/app")]
  let threads = [
    makeThread(id: "t-today", minutesAgo: 30, now: now),
    makeThread(id: "t-yesterday", minutesAgo: 60 * 24, now: now),
    makeThread(id: "t-week", minutesAgo: 60 * 24 * 4, now: now),
    makeThread(id: "t-old", minutesAgo: 60 * 24 * 12, now: now),
  ]
  let options = SidebarViewOptions(groupBy: .updated)
  let sections = options.threadSections(from: threads, repositories: repos, now: now, calendar: calendar, language: .en)
  #expect(sections.map(\.id) == ["updated:today", "updated:yesterday", "updated:week", "updated:older"])
  #expect(sections.map(\.title) == ["Today", "Yesterday", "Last 7 Days", "Older"])
}

@MainActor
@Test func persistsSidebarOptionsWithoutTriggeringAppWideOnChange() async throws {
  try await withTemporaryDefaults { defaults in
    let first = Preferences(defaults)
    var onChangeCount = 0
    first.onChange = { onChangeCount += 1 }
    first.sidebarOptions.groupBy = .status
    first.sidebarOptions.threadSort = .status
    first.sidebarOptions.toggle(.needsYou)
    first.sidebarOptions.showArchived = true

    #expect(onChangeCount == 0)

    let second = Preferences(defaults)
    #expect(second.sidebarOptions.groupBy == .status)
    #expect(second.sidebarOptions.threadSort == .status)
    #expect(second.sidebarOptions.filterStatuses == [.needsYou])
    #expect(second.sidebarOptions.showArchived == true)
  }
}
