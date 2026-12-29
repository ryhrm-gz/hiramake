import HiramakeCore
import SwiftUI

/// What is filled in for a new project. What is typed is here first, and goes to the page with each change.
@MainActor
@Observable
final class ProjectDraft {
  /// As the page last told it.
  var form: ProjectFormState
  var name: String { didSet { if name != oldValue { tell() } } }
  var goal: String { didSet { if goal != oldValue { tell() } } }
  @ObservationIgnored let perform: (ProjectFormAction) -> Void

  init(_ form: ProjectFormState, perform: @escaping (ProjectFormAction) -> Void) {
    self.form = form
    name = form.name
    goal = form.goal
    self.perform = perform
  }

  var canCreate: Bool { form.canCreate(named: name) }

  func submit() { if canCreate { perform(.submit) } }

  func close() { if !form.creating { perform(.close) } }

  private func tell() { perform(.edit(name: name, goal: goal)) }
}

/// The dialog for a new project: its name and its goal, and below them its repositories and the model of its lead, both
/// already picked.
struct ProjectDialogView: View {
  @Environment(\.colorScheme) private var colorScheme
  let draft: ProjectDraft
  let frame: WindowFrame

  var body: some View {
    VStack(spacing: 0) {
      ProjectDialogHeader(draft: draft)
      ProjectFields(draft: draft)
      if let error = draft.form.error { ProjectError(text: error) }
      ProjectDialogFooter(draft: draft, isAddingRepository: frame.sidebar?.addingRepository == true)
    }
    .frame(width: 460)
    .foregroundStyle(Flexoki.tx)
    .tint(Flexoki.tx)
    // A raised ground, which in the dark is a lighter one.
    .background(colorScheme == .dark ? Flexoki.bg2 : Flexoki.bg)
  }
}

private struct ProjectDialogHeader: View {
  @Environment(Preferences.self) private var preferences
  let draft: ProjectDraft

  var body: some View {
    let s = preferences.language.strings
    HStack {
      Text(s.sidebar.newProject).font(.system(size: 12)).foregroundStyle(Flexoki.tx2).accessibilityAddTraits(.isHeader)
      Spacer()
      Button(action: draft.close) { PageIcon.close.image() }
        .buttonStyle(IconButtonStyle())
        .accessibilityLabel(s.common.close)
        .disabled(draft.form.creating)
    }
    .padding(EdgeInsets(top: 8, leading: 18, bottom: 0, trailing: 8))
  }
}

/// The name, from which Return goes on to the goal. Both can be written in also while the project is made, or they would
/// lose the keyboard and not have it when that fails.
private struct ProjectFields: View {
  @Environment(Preferences.self) private var preferences
  @Bindable var draft: ProjectDraft
  @FocusState private var isNaming: Bool
  @State private var goalBox = GoalBox()

  var body: some View {
    let s = preferences.language.strings.projectForm
    VStack(alignment: .leading, spacing: 4) {
      TextField(s.name, text: $draft.name, prompt: Text(s.namePlaceholder).foregroundStyle(Flexoki.tx2))
        .labelsHidden()
        .textFieldStyle(.plain)
        .font(.system(size: 17, weight: .semibold))
        .frame(height: 32)
        .focused($isNaming)
        .onSubmit { goalBox.takeKeyboard() }
      GrowingTextBox(
        text: draft.goal, label: s.goal, placeholder: s.goalPlaceholder,
        style: TextBoxStyle(font: .systemFont(ofSize: 14), lineSpacing: 5), heights: 68...220,
        make: { GrowingTextView(usingTextLayoutManager: false) },
        onChange: { draft.goal = $0 },
        update: { goalBox.view = $0 })
    }
    .padding(EdgeInsets(top: 4, leading: 18, bottom: 12, trailing: 18))
    .onAppear { isNaming = true }
  }
}

/// The text box of the goal, for the keyboard to be given to it.
@MainActor
private final class GoalBox {
  weak var view: NSTextView?

  func takeKeyboard() { view?.window?.makeFirstResponder(view) }
}

/// Why the project could not be made.
private struct ProjectError: View {
  let text: String

  var body: some View {
    Text(text)
      .font(.system(size: 13))
      .lineSpacing(3)
      .foregroundStyle(Flexoki.reTx)
      .textSelection(.enabled)
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 12)
      .padding(.vertical, 8)
      .background(Flexoki.reBg, in: .rect(cornerRadius: 10))
      .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Flexoki.reUi) }
      .padding(EdgeInsets(top: 0, leading: 12, bottom: 12, trailing: 12))
      .onAppear { AccessibilityNotification.Announcement(text).post() }
  }
}

private struct ProjectDialogFooter: View {
  @Environment(Preferences.self) private var preferences
  let draft: ProjectDraft
  let isAddingRepository: Bool

  var body: some View {
    let s = preferences.language.strings.projectForm
    let form = draft.form
    HStack(spacing: 2) {
      Group {
        if form.repositories.isEmpty {
          AddRepositoryButton { draft.perform(.addRepository) }.disabled(isAddingRepository)
        } else {
          RepositoriesPicker(form: form, isAddingRepository: isAddingRepository, perform: draft.perform)
        }
      }
      .disabled(form.creating)
      ModelPicker(label: s.leadModel, menu: form.modelMenu) {
        switch $0 {
        case .model(let provider, let value): draft.perform(.pickModel(provider, value))
        case .effort(let value): draft.perform(.pickEffort(value))
        case .none: break
        }
      }
      .help(s.leadModel)
      Spacer(minLength: 8)
      Button(action: draft.submit) {
        if form.creating {
          HStack(spacing: 6) {
            LoadingIcon()
            Text(s.creating)
          }
        } else {
          KeyedLabel(title: s.create, keys: "⌘↵")
        }
      }
      .buttonStyle(TextButtonStyle(tone: .primary))
      .fixedSize()
      .disabled(!draft.canCreate)
    }
    .padding(EdgeInsets(top: 10, leading: 10, bottom: 12, trailing: 12))
    .overlay(alignment: .top) { Flexoki.ui.frame(height: 1) }
  }
}

/// The picked repositories in short, with a menu that has all of them and stays while they are ticked.
private struct RepositoriesPicker: View {
  @Environment(Preferences.self) private var preferences
  let form: ProjectFormState
  let isAddingRepository: Bool
  let perform: (ProjectFormAction) -> Void
  @State private var menu = ListMenu(placement: .init(startsWithButton: true, maxHeight: 320))

  var body: some View {
    let s = preferences.language.strings.projectForm
    let picked = form.pickedLabel(in: preferences.language)
    let items = [
      form.repositories.map {
        ListMenu.Item(label: $0.name, note: $0.folder, isPicked: $0.picked, keepsOpen: true)
      },
      [ListMenu.Item(label: s.addAnother, icon: .folderPlus, isEnabled: !isAddingRepository)],
    ]
    GhostPopupButton(popup: menu.popup) {
      menu.toggle(items, onPick: pick)
    } label: {
      PageIcon.folder.image(size: 14)
      Text(picked ?? s.pickRepository).truncationMode(.middle)
    }
    .onChange(of: items) { menu.update(items, onPick: pick) }
    .help(s.repositories)
    .accessibilityLabel(s.repositories)
    .accessibilityValue(picked ?? "")
  }

  private func pick(_ index: Int) {
    guard form.repositories.indices.contains(index) else { return perform(.addRepository) }
    let repository = form.repositories[index]
    perform(.toggleRepository(id: repository.id, picked: !repository.picked))
  }
}

/// In the place of the menu while there is nothing to pick from.
private struct AddRepositoryButton: View {
  @Environment(Preferences.self) private var preferences
  let action: () -> Void
  @State private var isHovered = false

  var body: some View {
    Button(action: action) {
      HStack(spacing: 5) {
        PageIcon.folderPlus.image(size: 14)
        Text(preferences.language.strings.projectForm.addRepository)
      }
      .font(.system(size: 13, weight: .medium))
    }
    .buttonStyle(GhostButtonStyle(isLit: isHovered))
    .onHover { isHovered = $0 }
  }
}
