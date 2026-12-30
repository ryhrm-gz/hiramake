import Foundation
import Testing

@testable import HiramakeCore

/// Has a folder that is no repository, `/plain`, and one that is there already, `/taken`.
private actor FakeServer: RepositoryServer {
  var added: [String] = []

  func addRepository(at path: String, initGit: Bool) throws {
    if path == "/plain" && !initGit { throw RepositoryError.needsGit(path, outerRepository: "/") }
    added.append(path)
  }

  func createRepository(at path: String) throws {
    if path == "/taken" { throw RepositoryError.folderExists(path) }
    added.append(path)
  }
}

@MainActor
struct OnboardingTests {
  private let server = FakeServer()
  private let onboarding = Onboarding()

  private func goToRepository() {
    onboarding.connect(to: server)
    onboarding.leave(.appearance)
    onboarding.leave(.agents)
  }

  @Test func aSecondPressDoesNotSkipAStep() {
    onboarding.leave(.appearance)
    onboarding.leave(.appearance)
    #expect(onboarding.step == .agents)
  }

  @Test func aRepositoryNeedsTheServer() async throws {
    #expect(!onboarding.canAddRepository)
    try await onboarding.createRepository(at: "/new")
    #expect(onboarding.step == .appearance)
    onboarding.connect(to: server)
    #expect(onboarding.canAddRepository)
  }

  @Test func aRepositoryIsTheLastStep() async throws {
    goToRepository()
    try await onboarding.createRepository(at: "/new")
    #expect(onboarding.step == .done)
    #expect(await server.added == ["/new"])
  }

  @Test func theRepositoryCanWait() async {
    goToRepository()
    onboarding.leave(.repository)
    #expect(onboarding.step == .done)
    #expect(await server.added.isEmpty)
  }

  @Test func afterARefusalTheUserCanTryAgain() async throws {
    goToRepository()
    await #expect(throws: RepositoryError.folderExists("/taken")) { try await onboarding.createRepository(at: "/taken") }
    #expect(onboarding.step == .repository)
    #expect(onboarding.canAddRepository)
  }

  @Test func aFolderBecomesARepositoryOnlyWithConsent() async throws {
    goToRepository()
    try await onboarding.addRepository(at: "/plain") { outer in
      #expect(outer == "/")
      return false
    }
    #expect(onboarding.step == .repository)
    #expect(await server.added.isEmpty)
    try await onboarding.addRepository(at: "/plain") { _ in true }
    #expect(onboarding.step == .done)
    #expect(await server.added == ["/plain"])
  }

  @Test func theErrorsOfTheServerAreRead() throws {
    let errors = try JSONDecoder().decode([RepositoryError].self, from: fixtureData("repositoryErrors"))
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
