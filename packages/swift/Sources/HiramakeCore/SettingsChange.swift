/// One change to the server's settings, and what `PUT /settings` takes for it: only what it changes.
public enum SettingsChange: Equatable, Sendable {
  case worktreeRoot(String?)
  case autoDeleteWorktree(AutoDeleteWorktree)
  case deleteThreadsWithWorktree(Bool)
  case deleteBranchWithWorktree(Bool)
  case pullMainWorktree(Bool)
  case coAuthor(Bool)
  case branchPrefix(String)
  case naming(ModelChoice?)
  case prompt(Prompt, PromptSetting)
  case permissionMode(ProviderKind, String)
  case defaultModel(ProviderKind, String?)
  case defaultEffort(ProviderKind, EffortLevel?)
  /// A default model that is not visible any more goes with it.
  case visibleModels(ProviderKind, [String]?, clearsDefaultModel: Bool)
  case mcpPermissionMode(McpPermissionMode)
  case autoResumeOnUsageReset(Bool)

  func apply(to settings: inout ServerSettings) {
    switch self {
    case .worktreeRoot(let root): settings.worktreeRoot = root
    case .autoDeleteWorktree(let timing): settings.autoDeleteWorktree = timing
    case .deleteThreadsWithWorktree(let isOn): settings.deleteThreadsWithWorktree = isOn
    case .deleteBranchWithWorktree(let isOn): settings.deleteBranchWithWorktree = isOn
    case .pullMainWorktree(let isOn): settings.pullMainWorktree = isOn
    case .coAuthor(let isOn): settings.coAuthor = isOn
    case .branchPrefix(let prefix): settings.branchPrefix = prefix
    case .naming(let choice): settings.naming = choice
    case .prompt(let prompt, let setting): settings.prompts[prompt] = setting
    case .permissionMode(let provider, let mode):
      settings.agents[provider, default: AgentSettings()].permissionMode = mode
    case .defaultModel(let provider, let model):
      settings.agents[provider, default: AgentSettings()].defaultModel = model
    case .defaultEffort(let provider, let effort):
      settings.agents[provider, default: AgentSettings()].defaultEffort = effort
    case .visibleModels(let provider, let models, let clearsDefaultModel):
      settings.agents[provider, default: AgentSettings()].visibleModels = models
      if clearsDefaultModel { settings.agents[provider]?.defaultModel = nil }
    case .mcpPermissionMode(let mode): settings.mcpPermissionMode = mode
    case .autoResumeOnUsageReset(let isOn): settings.autoResumeOnUsageReset = isOn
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
    case .autoDeleteWorktree(let timing):
      try patch.encode(timing, forKey: Key("autoDeleteWorktree"))
    case .deleteThreadsWithWorktree(let isOn):
      try patch.encode(isOn, forKey: Key("deleteThreadsWithWorktree"))
    case .deleteBranchWithWorktree(let isOn):
      try patch.encode(isOn, forKey: Key("deleteBranchWithWorktree"))
    case .pullMainWorktree(let isOn):
      try patch.encode(isOn, forKey: Key("pullMainWorktree"))
    case .coAuthor(let isOn):
      try patch.encode(isOn, forKey: Key("coAuthor"))
    case .branchPrefix(let prefix):
      try patch.encode(prefix, forKey: Key("branchPrefix"))
    case .naming(let choice):
      try patch.encode(choice, forKey: Key("naming"))
    case .prompt(let prompt, let setting):
      var prompts = patch.nestedContainer(keyedBy: Key.self, forKey: Key("prompts"))
      try prompts.encode(setting, forKey: Key(prompt.rawValue))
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
    case .mcpPermissionMode(let mode):
      try patch.encode(mode, forKey: Key("mcpPermissionMode"))
    case .autoResumeOnUsageReset(let isOn):
      try patch.encode(isOn, forKey: Key("autoResumeOnUsageReset"))
    }
  }
}
