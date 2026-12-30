// The form for a new project, as the page tells it (`packages/protocol/src/window.ts`).

/// The form for a new project, shown in a dialog over the window. It is there while that is open.
public struct ProjectFormState: Decodable, Equatable, Sendable {
  public struct Repository: Decodable, Equatable, Identifiable, Sendable {
    public let repositoryId: String
    public let name: String
    /// Its folder, as it is shown.
    public let folder: String
    public let picked: Bool

    public var id: String { repositoryId }
  }

  /// The dialog takes these two only as it opens: from then on it has what is typed first.
  public let name: String
  public let goal: String
  public let repositories: [Repository]
  /// What the lead runs with.
  let provider: ProviderKind
  let model: String
  let agents: [ModelMenu.Agent]
  let effort: ModelMenu.Effort?
  let connected: Bool
  /// The project is on its way, and nothing can be changed.
  public let creating: Bool
  /// Why it could not be made.
  public let error: String?

  public var modelMenu: ModelMenu {
    ModelMenu(provider: provider, model: model, agents: agents, effort: effort, isFixed: creating)
  }

  /// Whether the project can be made with this name, which the page may not have yet.
  public func canCreate(named name: String) -> Bool {
    connected && !creating && !name.allSatisfy(\.isWhitespace) && repositories.contains(where: \.picked)
  }

  /// The picked repositories in short. Nil while none is.
  public func pickedLabel(in language: AppLanguage) -> String? {
    let picked = repositories.filter(\.picked)
    guard let first = picked.first else { return nil }
    let others = picked.count - 1
    return others == 0 ? first.name : language.strings.projectForm.andMore(count: others, name: first.name)
  }
}

public enum ProjectFormAction: Equatable, Sendable {
  case edit(name: String, goal: String)
  case toggleRepository(id: String, picked: Bool)
  /// One that is not on the list yet, which is picked once it is.
  case addRepository
  case pickModel(ProviderKind, String)
  case pickEffort(String)
  case submit
  /// What is filled in stays for the next time.
  case close

  /// As the page takes it.
  var message: [String: Any] {
    switch self {
    case .edit(let name, let goal): ["_tag": "Edited", "name": name, "goal": goal]
    case .toggleRepository(let id, let picked): ["_tag": "ToggledRepository", "repositoryId": id, "picked": picked]
    case .addRepository: ["_tag": "ClickedAddRepository"]
    case .pickModel(let provider, let value):
      ["_tag": "PickedModel", "provider": provider.rawValue, "value": value]
    case .pickEffort(let value): ["_tag": "PickedEffort", "value": value]
    case .submit: ["_tag": "Submitted"]
    case .close: ["_tag": "Closed"]
    }
  }
}
