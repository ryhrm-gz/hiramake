import HiramakeCore
import SwiftUI

/// Shows the form for a new project, for as long as the page has it.
struct ProjectSheet: ViewModifier {
  @Environment(AppModel.self) private var app
  @State private var isShown = false

  func body(content: Content) -> some View {
    let frame = app.frame
    content
      .onChange(of: frame.projectForm != nil) { isShown = frame.projectForm != nil }
      .sheet(isPresented: $isShown) {
        // What is filled in stays with the page for the next time.
        if frame.projectForm != nil { frame.perform(.projectForm(.close)) }
      } content: {
        if let form = frame.projectForm {
          ProjectForm(form: form, name: form.name, goal: form.goal) { frame.perform(.projectForm($0)) }
        }
      }
  }
}

/// The name and the goal, and below them the repositories and the model of the lead, both already picked.
private struct ProjectForm: View {
  @Environment(Preferences.self) private var preferences
  let form: ProjectFormState
  /// What is typed is here first, and goes to the page with each change.
  @State var name: String
  @State var goal: String
  let perform: (ProjectFormAction) -> Void
  @State private var isBrowsing = false
  /// The repositories there were before one was added, which is picked once it is there.
  @State private var before: Set<String>?
  @FocusState private var focus: Field?

  private enum Field { case name, goal }

  var body: some View {
    let s = preferences.language.strings
    SheetFrame(title: s.sidebar.newProject) {
      Form {
        Section {
          TextField(s.projectForm.name, text: $name, prompt: Text(s.projectForm.namePlaceholder))
            .font(.headline)
            .focused($focus, equals: .name)
            .submitLabel(.next)
            .onSubmit { focus = .goal }
          TextField(s.projectForm.goal, text: $goal, prompt: Text(s.projectForm.goalPlaceholder), axis: .vertical)
            .lineLimit(3...10)
            .focused($focus, equals: .goal)
        }
        .listRowBackground(Flexoki.card)
        Section(s.projectForm.repositories) {
          ForEach(form.repositories) { repository in
            RepositoryToggle(repository: repository) { perform(.toggleRepository(id: repository.id, picked: $0)) }
          }
          Button(form.repositories.isEmpty ? s.projectForm.addRepository : s.projectForm.addAnother, icon: .folderPlus) {
            isBrowsing = true
          }
        }
        .listRowBackground(Flexoki.card)
        Section {
          HStack {
            Text(s.projectForm.leadModel).accessibilityHidden(true)
            Spacer()
            ModelButton(label: s.projectForm.leadModel, menu: form.modelMenu) {
              switch $0 {
              case .model(let provider, let value): perform(.pickModel(provider, value))
              case .effort(let value): perform(.pickEffort(value))
              case .none: break
              }
            }
          }
        } footer: {
          if let error = form.error { Text(error).foregroundStyle(Flexoki.reTx) }
        }
        .listRowBackground(Flexoki.card)
      }
      .paper()
      .disabled(form.creating)
      .safeAreaInset(edge: .bottom) {
        Button { perform(.submit) } label: {
          HStack(spacing: 8) {
            if form.creating { LoadingIcon(size: 18) }
            Text(form.creating ? s.projectForm.creating : s.projectForm.create)
          }
        }
        .buttonStyle(WideButtonStyle())
        .disabled(!form.canCreate(named: name))
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
        .background(Flexoki.side)
      }
    }
    .foregroundStyle(Flexoki.tx)
    .interactiveDismissDisabled(form.creating)
    .onAppear { if name.isEmpty { focus = .name } }
    .onChange(of: [name, goal]) { perform(.edit(name: name, goal: goal)) }
    .onChange(of: form.repositories.map(\.id)) { _, ids in
      guard let before, let added = form.repositories.first(where: { !before.contains($0.id) }) else { return }
      self.before = nil
      if !added.picked { perform(.toggleRepository(id: added.id, picked: true)) }
    }
    .sheet(isPresented: $isBrowsing) {
      let known = Set(form.repositories.map(\.id))
      FolderBrowser(purpose: .addRepository) { _ in before = known }
    }
  }
}

private struct RepositoryToggle: View {
  let repository: ProjectFormState.Repository
  let onToggle: (Bool) -> Void

  var body: some View {
    Button {
      onToggle(!repository.picked)
    } label: {
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 1) {
          Text(repository.name).lineLimit(1)
          Text(repository.folder).font(.caption).foregroundStyle(Flexoki.tx2).lineLimit(1).truncationMode(.head)
        }
        Spacer(minLength: 0)
        if repository.picked { PageIcon.check.image(size: 18).accessibilityHidden(true) }
      }
      .contentShape(.rect)
    }
    .accessibilityAddTraits(repository.picked ? .isSelected : [])
  }
}
