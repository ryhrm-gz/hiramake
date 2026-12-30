import HiramakeCore
import Observation
import UIKit

/// The one Mac that the phone is paired with, the way there, and what is shown of it.
@Observable
final class AppModel {
  enum Phase: Equatable {
    /// There is no Mac yet.
    case pairing
    case connecting
    /// It does not answer. The app goes on trying.
    case unreachable
    /// The Mac no longer lets this phone in.
    case unpaired
    case open
  }

  let preferences = Preferences()
  let frame = WindowFrame()
  let page: Page
  let composers: Composers
  let settings = SettingsStore()
  let usage = UsageStore()
  let resources = ResourceStore()
  let notices: Notices
  private(set) var phase = Phase.pairing
  private(set) var mac: PairedMac?
  /// Nil while there is no Mac.
  private(set) var client: ServerClient?
  /// The threads that wait for the user.
  private(set) var waiting: [NamedThread] = []
  private(set) var isPairing = false
  /// Why the phone could not be paired, until the user has read it.
  var pairingError: String?
  /// The worktree is over the home screen.
  var isWorkspaceOpen = false { didSet { frontChanged() } }

  @ObservationIgnored private let tunnel = Tunnel()
  @ObservationIgnored private var connecting: Task<Void, Never>?
  @ObservationIgnored private var feed: NotificationFeed?
  @ObservationIgnored private var isActive = true
  @ObservationIgnored private var leftAt: Date?
  /// A worktree or a project is being made, which is shown once it is there.
  @ObservationIgnored private var opensNext = false

  init() {
    let language = preferences.language
    page = Page(frame: frame, language: language)
    composers = Composers(frame: frame, usage: usage, preferences: preferences)
    notices = Notices(preferences: preferences)
    resources.language = language
    composers.onHeight = { [page] in page.setComposerHeight($1, of: $0) }
    composers.onUsageWidth = { [page] in page.setUsageWidth($1, of: $0) }
    page.onFailure = { [weak self] in self?.connect() }
    preferences.onChange = { [weak self] in self?.preferencesChanged() }
    let waitingList = WaitingList(notices: notices) { [weak self] in self?.waiting = $0 }
    feed = NotificationFeed(preferences: preferences, display: waitingList)
    self.waitingList = waitingList
    notices.onOpen = { [weak self] in self?.open($0) }
    notices.isShown = { [weak self] in self?.isShown($0) ?? false }
    applyTheme()
    follow()
    if let (mac, token) = PairedMac.load() {
      self.mac = mac
      use(token)
      connect()
    }
  }

  /// The feed does not keep it.
  @ObservationIgnored private var waitingList: WaitingList?

  // MARK: The Mac

  /// Takes a link as the Mac shows it, scanned, pasted or opened from another app.
  func pair(with text: String) async {
    guard !isPairing else { return }
    let s = preferences.language.strings.phone
    guard let link = PairingLink(text) else {
      pairingError = s.invalidLink
      return
    }
    if let mac {
      guard await Dialogs.confirm(
        s.unpairTitle(name: mac.name), nil, action: s.unpairConfirm, isDestructive: true, in: preferences.language)
      else { return }
      await unpair()
    }
    isPairing = true
    defer { isPairing = false }
    tunnel.open(to: link.address)
    let guest = ServerClient(ServerConnection(url: Tunnel.url, webURL: Tunnel.url, token: ""))
    // The system first asks the user whether the app may reach the network at all.
    for attempt in 1... {
      do {
        let paired = try await guest.pair(code: link.code, name: UIDevice.current.name)
        try Token.save(paired.token)
        let mac = PairedMac(name: paired.computerName, address: link.address)
        mac.save()
        self.mac = mac
        use(paired.token)
        connect()
        return
      } catch let error as URLError where error.code != .badServerResponse {
        if attempt < 6 {
          try? await Task.sleep(for: .seconds(2))
          continue
        }
        pairingError = "\(s.unreachable(name: link.computerName))\n\n\(s.unreachableHint)"
      } catch is URLError {
        pairingError = s.codeUsed
      } catch {
        pairingError = error.localizedDescription
      }
      break
    }
    tunnel.close()
  }

  /// The user is done with this Mac.
  func unpair() async {
    // If it does not hear of it now, the user can remove the phone there.
    try? await client?.leave()
    await forget()
    phase = .pairing
  }

  /// Goes back to where a new link is asked for.
  func startOver() { phase = .pairing }

  private func forget() async {
    connecting?.cancel()
    PairedMac.forget()
    mac = nil
    use(nil)
    tunnel.close()
    isWorkspaceOpen = false
    waiting = []
    notices.withdrawAll()
    await page.clear()
  }

  private func use(_ token: String?) {
    client = token.map { ServerClient(ServerConnection(url: Tunnel.url, webURL: Tunnel.url, token: $0)) }
    page.connect(to: client)
    composers.connect(to: client)
    settings.connect(to: client)
    usage.connect(to: client)
    resources.connect(to: client)
    notices.connect(to: client)
    feed?.connect(to: client)
  }

  /// Looks for the Mac until it is there, and loads the page from it.
  func connect() {
    guard let mac, let client else { return }
    phase = .connecting
    connecting?.cancel()
    tunnel.open(to: mac.address)
    connecting = Task {
      while !Task.isCancelled {
        if isActive {
          do {
            try await greet(client)
            let url = try await client.loginURL(timeout: 10)
            if !Task.isCancelled { page.load(url) }
            return
          } catch is ServerClient.Unauthorized {
            return await refused()
          } catch {
            if !Task.isCancelled { phase = .unreachable }
          }
        }
        try? await Task.sleep(for: .seconds(3))
      }
    }
  }

  /// Hears from the Mac what it is called and where else it can be found from now on.
  private func greet(_ client: ServerClient) async throws {
    let host = try await client.mobileHost()
    guard var next = mac, !host.hosts.isEmpty else { return }
    next.name = host.computerName
    next.address.hosts = host.hosts
    guard next != mac else { return }
    mac = next
    next.save()
    tunnel.open(to: next.address)
  }

  /// Whether the Mac still knows this phone, once the page has lost it.
  private func check() {
    guard let client, phase == .open else { return }
    Task {
      do { try await greet(client) } catch is ServerClient.Unauthorized { await refused() } catch {}
    }
  }

  private func refused() async {
    guard mac != nil else { return }
    await forget()
    phase = .unpaired
  }

  // MARK: What is shown

  func open(_ subject: NoticeSubject) {
    page.open(subject)
    notices.opened(subject)
    isWorkspaceOpen = true
  }

  /// A worktree or a project, by its folder.
  func open(path: String) {
    if frame.sidebar?.activePath != path { frame.perform(.selectWorktree(path: path)) }
    isWorkspaceOpen = true
  }

  /// Has the page make one, and shows it as soon as it is there.
  func create(_ action: WindowAction) {
    opensNext = true
    frame.perform(action)
  }

  func openLink(_ url: URL) {
    if PairingLink(url.absoluteString) != nil {
      Task { await pair(with: url.absoluteString) }
    } else if let subject = NoticeSubject(link: url), mac != nil {
      open(subject)
    }
  }

  private func isShown(_ subject: NoticeSubject) -> Bool {
    guard isActive, isWorkspaceOpen, let pane = frame.focusedPane?.state else { return false }
    return switch subject {
    case .thread(let id): pane.activeKey == id
    case .pullRequest(let path): pane.path == path && pane.activeKey == ToolTab.pullRequest.rawValue
    }
  }

  // MARK: The app

  func cameToFront() {
    isActive = true
    frontChanged()
    guard mac != nil else { return }
    // Until then the system lets the app go on.
    if let leftAt, Date.now.timeIntervalSince(leftAt) > 5 { tunnel.renew() }
    leftAt = nil
    page.refresh()
    usage.refresh()
    check()
    Task { await notices.readPermission() }
  }

  func wentAway() {
    if isActive { leftAt = .now }
    isActive = false
    frontChanged()
    Task { await settings.saveTyped() }
  }

  private func frontChanged() { page.setInFront(isActive && isWorkspaceOpen) }

  private func preferencesChanged() {
    page.setLanguage(preferences.language)
    composers.language = preferences.language
    resources.language = preferences.language
    notices.tellAddress()
    applyTheme()
  }

  private func applyTheme() {
    let style: UIUserInterfaceStyle =
      switch preferences.theme {
      case .light: .light
      case .dark: .dark
      case .system: .unspecified
      }
    for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
      for window in scene.windows { window.overrideUserInterfaceStyle = style }
    }
  }

  /// There is a window to set it on only by then.
  func appeared() { applyTheme() }

  private func follow() {
    Task { [weak self, frame] in
      for await isThere in Observations({ frame.sidebar != nil }) where isThere {
        guard let self, mac != nil, phase != .open else { continue }
        phase = .open
        await notices.askPermission()
      }
    }
    Task { [weak self, frame] in
      for await isConnected in Observations({ frame.sidebar?.connected }) where isConnected == false { self?.check() }
    }
    Task { [weak self, frame] in
      var before: String?
      for await path in Observations({ frame.sidebar?.activePath }) {
        guard let self else { return }
        defer { before = path }
        guard opensNext, let path, let before, path != before else { continue }
        opensNext = false
        isWorkspaceOpen = true
      }
    }
    Task { [weak self, frame] in
      for await error in Observations({ frame.sidebar?.error }) {
        guard let error, let self else { continue }
        opensNext = false
        await Dialogs.tell(error, in: preferences.language)
        frame.perform(.dismissError)
      }
    }
    // Only the shown agents are asked, so an unused one never starts a process.
    Task { [weak self, usage, frame] in
      for await providers in Observations({ Set(frame.composerStates.values.map(\.provider)) }) {
        guard let self else { return }
        usage.show(providers, refresh: isActive)
      }
    }
    // A turn that ends has used some of the plan.
    Task { [weak self, usage, frame] in
      var before = frame.sidebar?.runningCounts
      for await running in Observations({ frame.sidebar?.runningCounts }) {
        guard let self else { return }
        defer { before = running }
        if running != before, isActive { usage.refresh() }
      }
    }
    // So does a long one, and what the user does elsewhere.
    Task { [weak self] in
      while true {
        try? await Task.sleep(for: .seconds(60))
        guard let self else { return }
        if isActive { usage.refresh() }
      }
    }
  }
}

/// Passes on what the Mac tells to the phone's notifications, and the threads that wait to the home screen.
private final class WaitingList: NotificationDisplay {
  private let notices: Notices
  private let onWaiting: ([NamedThread]) -> Void

  init(notices: Notices, onWaiting: @escaping ([NamedThread]) -> Void) {
    self.notices = notices
    self.onWaiting = onWaiting
  }

  var isWatched: Bool { notices.isWatched }
  func show(_ notice: UserNotice, sound: NoticeSound) { notices.show(notice, sound: sound) }
  func showWaiting(_ threads: [NamedThread]) {
    onWaiting(threads)
    notices.showWaiting(threads)
  }
}
