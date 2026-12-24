import CoreGraphics
import Testing

@testable import HiramakeCore

private let claude = ModelMenu.Agent(
  provider: .claude,
  models: [.init(value: "default", label: "CLI default", resolved: "Opus 5"), .init(value: "opus", label: "Opus 5")])
private let antigravity = ModelMenu.Agent(provider: .antigravity, models: [.init(value: "gemini", label: "Gemini 4")])
private let efforts = ModelMenu.Effort(
  value: "high", options: [.init(value: "low", label: "Low"), .init(value: "high", label: "High")])

private func menu(
  _ provider: ProviderKind? = .claude, _ model: String = "opus", agents: [ModelMenu.Agent] = [claude, antigravity],
  effort: ModelMenu.Effort? = efforts, noneLabel: String? = nil, isFixed: Bool = false
) -> ModelMenu {
  ModelMenu(provider: provider, model: model, agents: agents, effort: effort, noneLabel: noneLabel, isFixed: isFixed)
}

private let screen = CGRect(x: 0, y: 0, width: 1000, height: 800)

@MainActor
private func open(_ menu: ModelMenu, at button: CGPoint = CGPoint(x: 500, y: 100)) -> ModelPicking {
  let button = CGRect(origin: button, size: CGSize(width: 100, height: 28))
  return ModelPicking(menu, button: button, window: screen, screen: screen)
}

extension CGRect {
  fileprivate var middle: CGPoint { CGPoint(x: midX, y: midY) }
}

@MainActor
struct ModelPickingTests {
  @Test func thereIsARowForWhatCanBePicked() {
    #expect(open(menu()).sections == [.provider, .model, .effort])
    #expect(open(menu(agents: [claude])).sections == [.model, .effort])
    #expect(open(menu(agents: [claude], effort: nil)).sections == [.model])
    #expect(open(menu(nil, "", effort: nil, noneLabel: "None")).sections == [.provider])
  }

  @Test func thePointerOpensTheChoicesOfARow() {
    let picking = open(menu())
    let layout = picking.layout
    #expect(picking.section == nil)
    picking.pointer(at: layout.section(2).middle, time: 0)
    #expect(picking.section == .effort && picking.item == nil)
    let items = layout.items(of: 2)
    picking.pointer(at: CGPoint(x: items.midX, y: items.minY + 10), time: 0)
    #expect(picking.item == 0 && picking.pick(0) == .effort("low"))
    // What is picked already is not picked again.
    #expect(picking.pick(1) == nil)
  }

  @Test func anotherRowOpensAtOnce() {
    let picking = open(menu())
    for index in [1, 2, 1, 0] {
      picking.pointer(at: picking.layout.section(index).middle, time: 0)
      #expect(picking.openIndex == index && !picking.isWaiting)
    }
  }

  @Test(arguments: [500.0, 890.0])
  func theChoicesStayWhileThePointerIsOnItsWayToThem(x: Double) {
    let picking = open(menu(), at: CGPoint(x: x, y: 100))
    let layout = picking.layout
    let start = layout.section(1).middle
    // To the side that the choices are on, over the row below.
    let side: CGFloat = layout.items(of: 1).midX > start.x ? 1 : -1
    let crossing = CGPoint(x: start.x + side * 80, y: start.y + 20)
    #expect(layout.section(2).contains(crossing))

    picking.pointer(at: start, time: 0)
    picking.pointer(at: crossing, time: 1)
    #expect(picking.section == .model && picking.isWaiting)
    picking.pointer(at: layout.items(of: 1).middle, time: 1.05)
    #expect(picking.section == .model && picking.item != nil && !picking.isWaiting)

    // It rests there instead.
    picking.pointer(at: start, time: 2)
    picking.pointer(at: crossing, time: 2.1)
    picking.pointer(at: crossing, time: 2.15)
    #expect(picking.section == .model)
    picking.pointer(at: crossing, time: 2.25)
    #expect(picking.section == .effort && !picking.isWaiting)
  }

  @Test func theKeysGoThroughRowsAndChoices() {
    let picking = open(menu())
    picking.move(by: -1)
    #expect(picking.section == .effort)
    picking.move(by: 1)
    #expect(picking.section == .provider)
    picking.enter()
    #expect(picking.item == 0)
    picking.move(by: 1)
    #expect(picking.pick(picking.item!) == .model(.antigravity, ""))
    picking.leave()
    #expect(picking.item == nil && picking.section == .provider)
  }

  @Test func rowsThatGoTakeTheirChoicesAlong() {
    let picking = open(menu(noneLabel: "None"))
    picking.pointer(at: picking.layout.section(1).middle, time: 0)
    picking.update(menu(nil, "", effort: nil, noneLabel: "None"))
    #expect(picking.section == nil && picking.sections == [.provider])
  }

  @Test func nothingIsPickedWhileItCanNotChange() {
    let picking = open(menu(isFixed: true))
    picking.move(by: 1)
    #expect(picking.pick(1) == nil)
  }

  @Test func theCardsStayOnTheScreen() {
    let below = open(menu()).layout
    #expect(!below.opensUp && below.menu.minY > 128 && below.menu.maxX == 600)
    #expect(below.items(of: 0).minX > below.menu.midX)
    // In line with their row.
    let gap: CGFloat = below.section(1).minY - below.items(of: 1).minY
    #expect(gap == CGFloat(ModelMenuLayout.padding))

    let corner = open(menu(), at: CGPoint(x: 890, y: 760)).layout
    #expect(corner.opensUp && corner.menu.maxY < 760)
    #expect(corner.items(of: 2).maxX < corner.menu.midX)
    #expect(screen.contains(corner.area))

    let many = ModelMenu.Agent(provider: .claude, models: (0..<60).map { .init(value: "\($0)", label: "\($0)") })
    let long = open(menu(agents: [many])).layout
    #expect(screen.contains(long.area))
    let list = long.items(of: 0)
    let top = CGPoint(x: list.midX, y: list.minY + ModelMenuLayout.padding + 1)
    #expect(long.target(at: top, open: 0, offset: 300) == .item(10))
  }

  @Test func onlyTheProviderHasALineBelowIt() {
    let layout = open(menu()).layout
    #expect(layout.section(1).minY - layout.section(0).maxY == CGFloat(ModelMenuLayout.dividerHeight))
    #expect(layout.section(2).minY == layout.section(1).maxY)
    // A thread keeps its provider, and has no row for it.
    let thread = open(menu(agents: [claude])).layout
    #expect(thread.section(1).minY == thread.section(0).maxY)
  }
}
