import HiramakeCore
import SwiftUI

/// The files the message will carry, each with a button that takes it out.
struct AttachmentTray: View {
  let model: ComposerModel
  let state: ComposerState

  var body: some View {
    WrappingRow(spacing: 8) {
      ForEach(state.draft.attachments) { file in
        DraftFileView(file: file, image: model.uploads.image(file.key)) {
          model.enlarged = file.key
        } onRemove: {
          model.remove(file)
        }
        .disabled(state.sending)
      }
    }
    .padding([.horizontal, .top], 12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .contain)
    .accessibilityLabel(model.preferences.language.strings.composer.attachments)
  }
}

private struct DraftFileView: View {
  @Environment(Preferences.self) private var preferences
  let file: ComposerState.Draft.File
  let image: CGImage?
  let onEnlarge: () -> Void
  let onRemove: () -> Void
  @State private var isHovered = false
  @Environment(\.isEnabled) private var isEnabled

  var body: some View {
    Group {
      if let image {
        Thumbnail(name: file.name, image: image, action: onEnlarge)
      } else {
        FileChip(name: file.name)
          .modifier(Pulsing(isOn: file.attachment == nil))
          .accessibilityValue(file.attachment == nil ? preferences.language.strings.composer.uploading : "")
      }
    }
    .overlay(alignment: .topTrailing) {
      RemoveButton(name: file.name, action: onRemove)
        .offset(x: 6, y: -6)
        .opacity(isHovered && isEnabled ? 1 : 0)
    }
    .onHover { isHovered = $0 }
  }
}

private struct RemoveButton: View {
  @Environment(Preferences.self) private var preferences
  let name: String
  let action: () -> Void
  @State private var isHovered = false

  var body: some View {
    let s = preferences.language.strings.composer
    Button(action: action) {
      PageIcon.close.image(size: 12)
        .foregroundStyle(isHovered ? Flexoki.tx : Flexoki.tx2)
        .frame(width: 20, height: 20)
        .background(Flexoki.bg, in: .circle)
        .overlay { Circle().strokeBorder(Flexoki.ui2) }
        .contentShape(.circle)
    }
    .buttonStyle(.plain)
    .onHover { isHovered = $0 }
    .accessibilityLabel(s.removeAttachment(name: name))
    .help(s.remove)
  }
}

/// A file's icon and name.
private struct FileChip: View {
  let name: String

  var body: some View {
    HStack(spacing: 6) {
      PageIcon.file.image().foregroundStyle(Flexoki.tx2)
      Text(name).font(.system(size: 13)).lineLimit(1).truncationMode(.middle)
    }
    .padding(.horizontal, 10)
    .frame(height: 32)
    .frame(maxWidth: 240)
    .fixedSize()
    .background { RoundedRectangle(cornerRadius: 8).fill(Flexoki.ui).strokeBorder(Flexoki.ui2) }
    .help(name)
  }
}

/// An image as itself, which a click enlarges.
private struct Thumbnail: View {
  @Environment(Preferences.self) private var preferences
  let name: String
  let image: CGImage
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Image(decorative: image, scale: 1)
        .resizable()
        .scaledToFill()
        .frame(width: 56, height: 56)
        .background(Flexoki.ui)
        .clipShape(.rect(cornerRadius: 8))
        .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Flexoki.ui2) }
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(preferences.language.strings.composer.enlargeImage(name: name))
    .help(name)
  }
}

/// As many in a row as there is room for, along the bottom of each row.
private struct WrappingRow: Layout {
  let spacing: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let rows = rows(in: proposal.width ?? .infinity, subviews)
    let height = rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(rows.count - 1, 0))
    return CGSize(width: rows.map(\.width).max() ?? 0, height: height)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var y = bounds.minY
    for row in rows(in: bounds.width, subviews) {
      var x = bounds.minX
      for index in row.items {
        subviews[index].place(at: CGPoint(x: x, y: y + row.height), anchor: .bottomLeading, proposal: .unspecified)
        x += subviews[index].sizeThatFits(.unspecified).width + spacing
      }
      y += row.height + spacing
    }
  }

  private struct Row {
    var items: [Int] = []
    var width = 0.0
    var height = 0.0
  }

  private func rows(in width: CGFloat, _ subviews: Subviews) -> [Row] {
    var rows: [Row] = []
    for (index, subview) in subviews.enumerated() {
      let size = subview.sizeThatFits(.unspecified)
      if let last = rows.last, last.width + spacing + size.width <= width {
        rows[rows.count - 1].width += spacing + size.width
      } else {
        rows.append(Row(width: size.width))
      }
      rows[rows.count - 1].items.append(index)
      rows[rows.count - 1].height = max(rows[rows.count - 1].height, size.height)
    }
    return rows
  }
}
