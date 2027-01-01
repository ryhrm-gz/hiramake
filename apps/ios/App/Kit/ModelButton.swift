import HiramakeCore
import SwiftUI

/// Picks a model, and its effort where it has levels: the provider's logo and the model in short, which open a menu.
struct ModelButton: View {
  @Environment(Preferences.self) private var preferences
  let label: String
  let menu: ModelMenu
  let onPick: (ModelMenu.Choice) -> Void

  var body: some View {
    Menu {
      if let none = menu.noneLabel {
        choice(none, isPicked: menu.provider == nil) { onPick(.none) }
        Divider()
      }
      if menu.agents.count == 1, let agent = menu.agents.first {
        models(of: agent)
      } else {
        ForEach(menu.agents, id: \.provider) { agent in
          Menu {
            models(of: agent)
          } label: {
            Label { Text(agent.provider.label) } icon: { Image(uiImage: agent.provider.logo.fitting(20)) }
          }
        }
      }
      if let effort = menu.effort {
        Divider()
        Menu {
          ForEach(effort.options) { option in
            choice(option.label, isPicked: option.value == effort.value) { onPick(.effort(option.value)) }
          }
        } label: {
          Text(preferences.language.strings.modelPicker.effort)
          if let label = menu.effortLabel { Text(label) }
        }
      }
    } label: {
      HStack(spacing: 6) {
        if let provider = menu.provider { ProviderLogo(provider: provider, size: 16) }
        Text(menu.modelLabel).lineLimit(1)
        if let effort = menu.effortLabel { Text(effort).foregroundStyle(Flexoki.tx2).lineLimit(1) }
      }
      .font(.subheadline)
      .foregroundStyle(Flexoki.tx)
      .frame(minHeight: 36)
      .contentShape(.rect)
    }
    // As a menu would turn the order around when it opens upwards.
    .menuOrder(.fixed)
    .disabled(menu.isFixed)
    .accessibilityLabel(label)
    .accessibilityValue([menu.modelLabel, menu.effortLabel].compactMap(\.self).joined(separator: " "))
  }

  private func models(of agent: ModelMenu.Agent) -> some View {
    ForEach(agent.models) { model in
      choice(
        model.label, detail: model.resolved, isPicked: menu.provider == agent.provider && menu.model == model.value
      ) { onPick(.model(agent.provider, model.value)) }
    }
  }

  private func choice(
    _ title: String, detail: String? = nil, isPicked: Bool, action: @escaping () -> Void
  ) -> some View {
    Toggle(isOn: Binding(get: { isPicked }, set: { _ in action() })) {
      Text(title)
      if let detail { Text(detail) }
    }
  }
}

extension UIImage {
  /// A menu draws an image at its own size.
  func fitting(_ side: CGFloat) -> UIImage {
    let scale = side / max(size.width, size.height, 1)
    let fitted = CGSize(width: size.width * scale, height: size.height * scale)
    return UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { _ in
      draw(in: CGRect(
        x: (side - fitted.width) / 2, y: (side - fitted.height) / 2, width: fitted.width, height: fitted.height))
    }.withRenderingMode(renderingMode)
  }
}
