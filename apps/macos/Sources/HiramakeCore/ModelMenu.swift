/// What there is to pick from where a model is picked, and what is picked: a provider, one of its models and, when that
/// has levels, its effort.
public struct ModelMenu: Equatable, Sendable {
  public struct Model: Decodable, Equatable, Identifiable, Sendable {
    /// Empty to leave it to the agent.
    public let value: String
    public let label: String
    /// The name of the model that this one, a default, stands for now.
    public let resolved: String?

    public var id: String { value }

    public init(value: String, label: String, resolved: String? = nil) {
      self.value = value
      self.label = label
      self.resolved = resolved
    }
  }

  public struct Agent: Decodable, Equatable, Sendable {
    public let provider: ProviderKind
    public let models: [Model]

    public init(provider: ProviderKind, models: [Model]) {
      self.provider = provider
      self.models = models
    }
  }

  public struct Effort: Decodable, Equatable, Sendable {
    public struct Option: Decodable, Equatable, Identifiable, Sendable {
      public let value: String
      public let label: String

      public var id: String { value }

      public init(value: String, label: String) {
        self.value = value
        self.label = label
      }
    }

    /// Empty while the agent decides.
    public let value: String
    /// From the least to the most, after the empty one.
    public let options: [Option]

    public init(value: String, options: [Option]) {
      self.value = value
      self.options = options
    }
  }

  public enum Choice: Equatable, Sendable {
    /// No model of its own (`noneLabel`).
    case none
    case model(ProviderKind, String)
    case effort(String)
  }

  /// Nil for no model of its own.
  public let provider: ProviderKind?
  public let model: String
  public let agents: [Agent]
  /// Nil for a model without levels.
  public let effort: Effort?
  /// What it is called to pick no model. Nil where there has to be one.
  public let noneLabel: String?
  public let isFixed: Bool

  public init(
    provider: ProviderKind?, model: String, agents: [Agent], effort: Effort?, noneLabel: String? = nil,
    isFixed: Bool = false
  ) {
    self.provider = provider
    self.model = model
    self.agents = agents
    self.effort = effort
    self.noneLabel = noneLabel
    self.isFixed = isFixed
  }

  func models(of provider: ProviderKind) -> [Model] {
    agents.first { $0.provider == provider }?.models ?? []
  }

  /// The picked model in short. A default goes by the name of the model it stands for.
  public var modelLabel: String {
    guard let provider else { return noneLabel ?? "" }
    guard let model = models(of: provider).first(where: { $0.value == model }) else { return model }
    return model.resolved ?? model.label
  }

  /// Nil while the agent decides.
  public var effortLabel: String? {
    guard let effort, !effort.value.isEmpty else { return nil }
    return effort.options.first { $0.value == effort.value }?.label
  }
}
