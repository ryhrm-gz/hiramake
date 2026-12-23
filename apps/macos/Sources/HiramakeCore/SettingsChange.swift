/// One change to the server's settings, and what `PUT /settings` takes for it: only what it changes.
public enum SettingsChange: Equatable, Sendable {
  case worktreeRoot(String?)
  case deleteThreadsWithWorktree(Bool)
  case deleteBranchWithWorktree(Bool)
  case pullPrimaryBranch(Bool)
  case branchNaming(ModelChoice?)
  case gitAction(GitAction, ModelChoice)
  case permissionMode(ProviderKind, PermissionMode)
  case defaultModel(ProviderKind, String?)
  case defaultEffort(ProviderKind, EffortLevel?)
  /// A default model that is not visible any more goes with it.
  case visibleModels(ProviderKind, [String]?, clearsDefaultModel: Bool)

  func apply(to settings: inout ServerSettings) {
    switch self {
    case .worktreeRoot(let root): settings.worktreeRoot = root
    case .deleteThreadsWithWorktree(let isOn): settings.deleteThreadsWithWorktree = isOn
    case .deleteBranchWithWorktree(let isOn): settings.deleteBranchWithWorktree = isOn
    case .pullPrimaryBranch(let isOn): settings.pullPrimaryBranch = isOn
    case .branchNaming(let choice): settings.branchNaming = choice
    case .gitAction(let action, let choice): settings.gitActions[action] = choice
    case .permissionMode(let provider, let mode):
      settings.agents[provider, default: AgentSettings()].permissionMode = mode
    case .defaultModel(let provider, let model):
      settings.agents[provider, default: AgentSettings()].defaultModel = model
    case .defaultEffort(let provider, let effort):
      settings.agents[provider, default: AgentSettings()].defaultEffort = effort
    case .visibleModels(let provider, let models, let clearsDefaultModel):
      settings.agents[provider, default: AgentSettings()].visibleModels = models
      if clearsDefaultModel { settings.agents[provider]?.defaultModel = nil }
    }
  }
}

extension SettingsChange: Encodable {
  private struct Key: CodingKey {
    let stringValue: String
    var intValue: Int? { nil }

    init(_ name: String) { stringValue = name }
    init?(stringValue: String) { self.init(stringValue) }
    init?(intValue: Int) { nil }
  }

  public func encode(to encoder: any Encoder) throws {
    var patch = encoder.container(keyedBy: Key.self)
    func agent(_ provider: ProviderKind) -> KeyedEncodingContainer<Key> {
      var agents = patch.nestedContainer(keyedBy: Key.self, forKey: Key("agents"))
      return agents.nestedContainer(keyedBy: Key.self, forKey: Key(provider.rawValue))
    }
    // A nil is written as null, which is a value of its own to the server.
    switch self {
    case .worktreeRoot(let root):
      try patch.encode(root, forKey: Key("worktreeRoot"))
    case .deleteThreadsWithWorktree(let isOn):
      try patch.encode(isOn, forKey: Key("deleteThreadsWithWorktree"))
    case .deleteBranchWithWorktree(let isOn):
      try patch.encode(isOn, forKey: Key("deleteBranchWithWorktree"))
    case .pullPrimaryBranch(let isOn):
      try patch.encode(isOn, forKey: Key("pullPrimaryBranch"))
    case .branchNaming(let choice):
      try patch.encode(choice, forKey: Key("branchNaming"))
    case .gitAction(let action, let choice):
      try patch.encode([action: choice], forKey: Key("gitActions"))
    case .permissionMode(let provider, let mode):
      var agent = agent(provider)
      try agent.encode(mode, forKey: Key("permissionMode"))
    case .defaultModel(let provider, let model):
      var agent = agent(provider)
      try agent.encode(model, forKey: Key("defaultModel"))
    case .defaultEffort(let provider, let effort):
      var agent = agent(provider)
      try agent.encode(effort, forKey: Key("defaultEffort"))
    case .visibleModels(let provider, let models, let clearsDefaultModel):
      var agent = agent(provider)
      try agent.encode(models, forKey: Key("visibleModels"))
      if clearsDefaultModel { try agent.encodeNil(forKey: Key("defaultModel")) }
    }
  }
}
