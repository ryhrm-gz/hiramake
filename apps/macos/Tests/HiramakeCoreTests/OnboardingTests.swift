import Foundation
import Testing

@testable import HiramakeCore

/// Has a folder that is no repository, `/plain`, and one that is there already, `/taken`.
private actor FakeServer: ProjectServer {
  var added: [String] = []

  func addProject(at path: String, initGit: Bool) throws {
    if path == "/plain" && !initGit { throw ProjectError.needsGit(path, outerRepository: "/") }
    added.append(path)
  }

  func createProject(at path: String) throws {
    if path == "/taken" { throw ProjectError.folderExists(path) }
    added.append(path)
  }
}

@MainActor
struct OnboardingTests {
  private let server = FakeServer()
  private let onboarding = Onboarding()

  private func goToProject() {
    onboarding.connect(to: server)
    onboarding.leave(.appearance)
    onboarding.leave(.agents)
  }

  @Test func aSecondPressDoesNotSkipAStep() {
    onboarding.leave(.appearance)
    onboarding.leave(.appearance)
    #expect(onboarding.step == .agents)
  }

  @Test func aProjectNeedsTheServer() async throws {
    #expect(!onboarding.canAddProject)
    try await onboarding.createProject(at: "/new")
    #expect(onboarding.step == .appearance)
    onboarding.connect(to: server)
    #expect(onboarding.canAddProject)
  }

  @Test func aProjectIsTheLastStep() async throws {
    goToProject()
    try await onboarding.createProject(at: "/new")
    #expect(onboarding.step == .done)
    #expect(await server.added == ["/new"])
  }

  @Test func theProjectCanWait() async {
    goToProject()
    onboarding.leave(.project)
    #expect(onboarding.step == .done)
    #expect(await server.added.isEmpty)
  }

  @Test func afterARefusalTheUserCanTryAgain() async throws {
    goToProject()
    await #expect(throws: ProjectError.folderExists("/taken")) { try await onboarding.createProject(at: "/taken") }
    #expect(onboarding.step == .project)
    #expect(onboarding.canAddProject)
  }

  @Test func aFolderBecomesARepositoryOnlyWithConsent() async throws {
    goToProject()
    try await onboarding.addProject(at: "/plain") { outer in
      #expect(outer == "/")
      return false
    }
    #expect(onboarding.step == .project)
    #expect(await server.added.isEmpty)
    try await onboarding.addProject(at: "/plain") { _ in true }
    #expect(onboarding.step == .done)
    #expect(await server.added == ["/plain"])
  }

  @Test func theErrorsOfTheServerAreRead() throws {
    let errors = try JSONDecoder().decode([ProjectError].self, from: fixtureData("projectErrors"))
    #expect(
      errors == [
        .invalidPath("/code/app"), .needsGit("/code/app", outerRepository: nil),
        .needsGit("/code/app", outerRepository: "/code"), .folderExists("/code/app"), .setupFailed("no space left"),
      ])
  }

  @Test func notificationsAreTurnedOnAndOffTogether() async throws {
    try await withTemporaryDefaults { defaults in
      let preferences = Preferences(defaults)
      #expect(preferences.isNotifying)
      let kind = try #require(NoticeKind.allCases.first)
      preferences[kind] = NoticeSetting(isOn: false, sound: .none)
      preferences.isNotifying = true
      #expect(!preferences[kind].isOn)
      preferences.isNotifying = false
      #expect(NoticeKind.allCases.allSatisfy { !Preferences(defaults)[$0].isOn })
      preferences.isNotifying = true
      #expect(NoticeKind.allCases.allSatisfy { preferences[$0].isOn })
      #expect(preferences[kind].sound == .none)
    }
  }

  @Test func theOnboardingIsShownOnce() async throws {
    try await withTemporaryDefaults { defaults in
      #expect(!Preferences(defaults).hasOnboarded)
      Preferences(defaults).hasOnboarded = true
      #expect(Preferences(defaults).hasOnboarded)
    }
  }
}
