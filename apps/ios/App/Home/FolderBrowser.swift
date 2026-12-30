import HiramakeCore
import SwiftUI

/// The folders of the Mac, to add a repository from, to make one in, or only to pick one.
struct FolderBrowser: View {
  enum Purpose: Hashable, Identifiable {
    case addRepository, createRepository
    /// Where new worktrees go.
    case worktreeRoot

    var id: Self { self }
  }

  @Environment(AppModel.self) private var app
  @Environment(Preferences.self) private var preferences
  @Environment(\.dismiss) private var dismiss
  let purpose: Purpose
  /// With the folder that was picked, added or made.
  var onDone: (String) -> Void = { _ in }
  @State private var folder: HostFolder?
  @State private var error: String?
  @State private var isLoading = false
  @State private var isWorking = false
  @State private var name = ""

  var body: some View {
    SheetFrame(title: title) {
      List {
        if purpose == .createRepository {
          TextField(language.strings.sidebar.repositoryName, text: $name)
            .autocorrectionDisabled()
            .textInputAutocapitalization(.never)
            .listRowBackground(Flexoki.card)
        }
        Section {
          if let parent = folder?.parent {
            Button { load(parent) } label: { row(language.strings.phone.parentFolder, icon: .arrowUp) }
          }
          ForEach(folder?.folders ?? []) { item in
            Button {
              load(item.path)
            } label: {
              row(item.name, icon: item.isRepository ? .gitBranch : .folder)
            }
          }
          if let folder, folder.folders.isEmpty {
            Text(language.strings.phone.noFolders).foregroundStyle(Flexoki.tx2)
          }
        } header: {
          if let folder { Text(folder.path).textCase(nil).lineLimit(1).truncationMode(.head) }
        } footer: {
          if let error { Text(error).foregroundStyle(Flexoki.reTx) }
        }
        .listRowBackground(Flexoki.card)
      }
      .paper()
      .overlay { if folder == nil, error == nil { LoadingIcon(size: 24) } }
      .safeAreaInset(edge: .bottom) {
        Button(actionTitle) { Task { await act() } }
          .buttonStyle(WideButtonStyle())
          .modifier(Pulsing(isOn: isWorking))
          .disabled(!canAct)
          .padding(.horizontal, 20)
          .padding(.vertical, 12)
          .background(Flexoki.side)
      }
    }
    .foregroundStyle(Flexoki.tx)
    .interactiveDismissDisabled(isWorking)
    .task { if folder == nil { load(nil) } }
  }

  private var language: AppLanguage { preferences.language }

  private var title: String {
    let s = language.strings
    return switch purpose {
    case .addRepository: s.sidebar.addRepository
    case .createRepository: s.repository.createDialogTitle
    case .worktreeRoot: s.phone.chooseFolder
    }
  }

  private var actionTitle: String {
    let s = language.strings.phone
    return switch purpose {
    case .addRepository: s.addFolder
    case .createRepository: s.createHere
    case .worktreeRoot: s.chooseFolder
    }
  }

  private var canAct: Bool {
    folder != nil && !isWorking && !isLoading && (purpose != .createRepository || !trimmedName.isEmpty)
  }

  private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

  private func row(_ title: String, icon: PageIcon) -> some View {
    HStack(spacing: 12) {
      icon.image(size: 18).foregroundStyle(Flexoki.tx2)
      Text(title).lineLimit(1).truncationMode(.middle)
      Spacer(minLength: 0)
    }
    .contentShape(.rect)
  }

  private func load(_ path: String?) {
    guard let client = app.client, !isLoading else { return }
    isLoading = true
    Task {
      defer { isLoading = false }
      do {
        folder = try await client.folders(in: path)
        error = nil
      } catch {
        self.error = error.localizedDescription
      }
    }
  }

  private func act() async {
    guard let folder, let client = app.client else { return }
    isWorking = true
    defer { isWorking = false }
    do {
      var path = folder.path
      switch purpose {
      case .worktreeRoot: break
      case .addRepository: guard try await add(path, to: client) else { return }
      case .createRepository:
        path = folder.path.hasSuffix("/") ? folder.path + trimmedName : "\(folder.path)/\(trimmedName)"
        try await client.createRepository(at: path)
      }
      onDone(path)
      dismiss()
    } catch let error as RepositoryError {
      self.error = error.message(in: language)
    } catch {
      self.error = error.localizedDescription
    }
  }

  /// False if the user does not want the folder to become a repository.
  private func add(_ path: String, to client: ServerClient) async throws -> Bool {
    do {
      try await client.addRepository(at: path, initGit: false)
    } catch RepositoryError.needsGit(_, let outerRepository) {
      let s = language.strings.repository
      let outerNote = outerRepository.map { s.confirmInitGitOuterNote(outerRepository: $0) } ?? ""
      let name = URL(filePath: path).lastPathComponent
      guard await Dialogs.confirm(
        s.confirmInitGitTitle(name: name), s.confirmInitGitDetail(outerNote: outerNote), action: language.strings.phone.initGit, in: language)
      else { return false }
      try await client.addRepository(at: path, initGit: true)
    }
    return true
  }
}
