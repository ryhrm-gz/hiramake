import CoreGraphics
import Foundation
import Observation

/// A `ModelMenu` that is open: a row each for the provider, the model and the effort, and the choices of one of them
/// beside it. The pointer opens them by being on the row, the keys by moving to it.
@MainActor
@Observable
public final class ModelPicking {
  public enum Section: Sendable {
    case provider, model, effort

    public func label(in language: AppLanguage) -> String {
      let s = language.strings.modelPicker
      return switch self {
      case .provider: s.provider
      case .model: s.model
      case .effort: s.effort
      }
    }
  }

  public struct Item: Equatable, Identifiable, Sendable {
    public let label: String
    /// The name of the model that a default stands for.
    public let detail: String?
    /// Whose logo it has.
    public let provider: ProviderKind?
    public let isPicked: Bool
    let choice: ModelMenu.Choice

    public var id: String { "\(choice)" }
  }

  public private(set) var menu: ModelMenu
  /// Whose choices are shown.
  public private(set) var section: Section?
  /// The highlighted one of the choices. Nil while the highlight is on the row.
  public private(set) var item: Int?
  /// How far the choices are scrolled.
  @ObservationIgnored public var offset = 0.0
  /// The pointer's way from the open row to its choices, which may cross other rows.
  @ObservationIgnored private var way: Way?
  /// Whether the pointer is on another row that is not open yet, and has to be told of again though it does not move.
  @ObservationIgnored public private(set) var isWaiting = false
  private let button: CGRect
  private let window: CGRect
  private let screen: CGRect

  private struct Way {
    /// Where the pointer was last on the open row.
    let from: CGPoint
    /// How far it still was from the choices when it last got nearer to them, and when that was.
    var distance: Double
    var since: TimeInterval
  }

  /// How long the pointer may rest on its way to the choices before the row below it opens.
  static let restingTime = 0.1

  /// Where things are on the screen, with y going down.
  public init(_ menu: ModelMenu, button: CGRect, window: CGRect, screen: CGRect) {
    self.menu = menu
    self.button = button
    self.window = window
    self.screen = screen
  }

  /// Without a model there is no more than that to pick, and with one provider nothing to pick it from.
  public var sections: [Section] {
    var sections: [Section] = []
    if menu.agents.count > 1 || menu.noneLabel != nil { sections.append(.provider) }
    if menu.provider != nil {
      sections.append(.model)
      if menu.effort != nil { sections.append(.effort) }
    }
    return sections
  }

  public func items(of section: Section) -> [Item] {
    switch section {
    case .provider:
      let none = menu.noneLabel.map {
        Item(label: $0, detail: nil, provider: nil, isPicked: menu.provider == nil, choice: .none)
      }
      return (none.map { [$0] } ?? [])
        + menu.agents.map {
          // It starts with its default model.
          Item(
            label: $0.provider.label, detail: nil, provider: $0.provider, isPicked: menu.provider == $0.provider,
            choice: .model($0.provider, ""))
        }
    case .effort:
      return menu.effort.map { effort in
        effort.options.map {
          Item(
            label: $0.label, detail: nil, provider: nil, isPicked: $0.value == effort.value, choice: .effort($0.value))
        }
      } ?? []
    case .model:
      guard let provider = menu.provider else { return [] }
      return menu.models(of: provider).map {
        Item(
          label: $0.label, detail: $0.resolved, provider: nil, isPicked: $0.value == menu.model,
          choice: .model(provider, $0.value))
      }
    }
  }

  /// What is picked in a row now.
  public func value(of section: Section, in language: AppLanguage = .fallback) -> String {
    switch section {
    case .provider: menu.provider?.label ?? menu.noneLabel ?? ""
    case .effort: menu.effortLabel ?? language.strings.common.default
    case .model: menu.modelLabel
    }
  }

  public var layout: ModelMenuLayout {
    let sections = sections
    return ModelMenuLayout(
      button: button, window: window, screen: screen, counts: sections.map { items(of: $0).count },
      dividesFirst: sections.first == .provider)
  }

  public var openIndex: Int? { section.flatMap { sections.firstIndex(of: $0) } }

  /// The choices or what is picked have changed.
  public func update(_ menu: ModelMenu) {
    self.menu = menu
    guard let section else { return }
    if !sections.contains(section) { show(nil) }
    if let item, item >= items(of: section).count { self.item = nil }
  }

  private func show(_ section: Section?) {
    way = nil
    item = nil
    guard section != self.section else { return }
    self.section = section
    offset = 0
  }

  // MARK: The pointer

  /// The pointer is at `point`.
  public func pointer(at point: CGPoint, time: TimeInterval) {
    let layout = layout
    isWaiting = false
    switch layout.target(at: point, open: openIndex, offset: offset) {
    case .item(let index):
      way = nil
      if item != index { item = index }
    case .section(let index):
      if section != sections[index], isOnItsWay(at: point, time: time, in: layout) {
        item = nil
        isWaiting = true
      } else {
        show(sections[index])
        way = Way(from: point, distance: Self.distance(from: point, to: layout.items(of: index), in: layout), since: time)
      }
    case .card:
      item = nil
    case nil:
      way = nil
      item = nil
    }
  }

  /// Whether the pointer still gets nearer to the choices, between the lines from where it left their row to their
  /// corners.
  private func isOnItsWay(at point: CGPoint, time: TimeInterval, in layout: ModelMenuLayout) -> Bool {
    guard let openIndex, var way else { return false }
    let choices = layout.items(of: openIndex)
    let distance = Self.distance(from: point, to: choices, in: layout)
    let start = Self.distance(from: way.from, to: choices, in: layout)
    guard start > 0, distance < start else { return false }
    let part = (start - distance) / start
    let top = way.from.y + (choices.minY - way.from.y) * part
    let bottom = way.from.y + (choices.maxY - way.from.y) * part
    guard point.y >= top, point.y <= bottom else { return false }
    if distance < way.distance {
      way.distance = distance
      way.since = time
      self.way = way
    }
    return time - way.since < Self.restingTime
  }

  /// To the side of the choices that is at the menu.
  private static func distance(from point: CGPoint, to choices: CGRect, in layout: ModelMenuLayout) -> Double {
    choices.midX > layout.menu.midX ? choices.minX - point.x : point.x - choices.maxX
  }

  // MARK: The keys

  /// To the next row or choice, around the ends.
  public func move(by step: Int) {
    func next(_ index: Int?, of count: Int) -> Int {
      guard let index else { return step > 0 ? 0 : count - 1 }
      return (index + step + count) % count
    }
    if let section, let item {
      self.item = next(item, of: items(of: section).count)
    } else if !sections.isEmpty {
      show(sections[next(openIndex, of: sections.count)])
    }
  }

  /// To the choices of the row.
  public func enter() {
    guard let section, item == nil else { return }
    let items = items(of: section)
    if !items.isEmpty { item = items.firstIndex(where: \.isPicked) ?? 0 }
  }

  public func leave() { item = nil }

  /// Nil for what is picked already.
  public func pick(_ index: Int) -> ModelMenu.Choice? {
    guard !menu.isFixed, let section else { return nil }
    let items = items(of: section)
    return items.indices.contains(index) && !items[index].isPicked ? items[index].choice : nil
  }
}
