import CoreGraphics
import Testing

@testable import HiramakeCore

private let screen = CGRect(x: 0, y: 0, width: 1000, height: 800)

/// As many rows of the usual height in each group.
private func rows(_ groups: [Int]) -> [[CGFloat]] { groups.map { Array(repeating: ModelMenuLayout.rowHeight, count: $0) } }

private func layout(
  x: Double = 500, y: Double = 100, width: Double = 210, groups: [Int], placement: ListMenuLayout.Placement = .init()
) -> ListMenuLayout {
  let button = CGRect(x: x, y: y, width: 100, height: 28)
  return ListMenuLayout(button: button, screen: screen, width: width, groups: rows(groups), placement: placement)
}

struct ListMenuLayoutTests {
  @Test func theCardIsBelowTheButtonUpToItsEnd() {
    #expect(layout(groups: [2]).card == CGRect(x: 390, y: 134, width: 210, height: 72))
  }

  @Test func theCardStaysOnTheScreen() {
    #expect(layout(x: 0, groups: [2]).card.minX == 8)
    #expect(layout(x: 950, groups: [2]).card.maxX == 992)
  }

  @Test func theCardIsAboveTheButtonWhereOnlyThereIsRoom() {
    #expect(layout(y: 750, groups: [2]).card.maxY == 744)
  }

  @Test func aLongListTakesTheLargerSide() {
    #expect(layout(y: 100, groups: [50]).card == CGRect(x: 390, y: 134, width: 210, height: 658))
    #expect(layout(y: 600, groups: [50]).card == CGRect(x: 390, y: 8, width: 210, height: 586))
  }

  @Test func theCardCanStartWithTheButton() {
    func card(x: Double) -> CGRect { layout(x: x, groups: [2], placement: .init(startsWithButton: true)).card }
    #expect(card(x: 500) == CGRect(x: 500, y: 134, width: 210, height: 72))
    #expect(card(x: 950).maxX == 992)
  }

  @Test func theCardCanPreferToBeAboveTheButton() {
    func card(y: Double, _ count: Int = 2) -> CGRect {
      layout(y: y, groups: [count], placement: .init(prefersAbove: true)).card
    }
    #expect(card(y: 300).maxY == 294)
    #expect(card(y: 50).minY == 84)
    #expect(card(y: 600, 50) == CGRect(x: 390, y: 8, width: 210, height: 586))
  }

  @Test func aLongListCanLeaveRoom() {
    #expect(layout(groups: [50], placement: .init(maxHeight: 360)).card.height == 360)
    #expect(layout(groups: [2], placement: .init(maxHeight: 360)).card.height == 72)
  }

  @Test func rowsCanDifferInHeight() {
    let layout = ListMenuLayout(
      button: CGRect(x: 500, y: 100, width: 100, height: 28), screen: screen, width: 210, groups: [[30], [46, 46]])
    #expect(layout.card.height == 143)
    func row(_ y: Double) -> Int? { layout.row(at: CGPoint(x: 400, y: layout.card.minY + y), offset: 0) }
    #expect(row(35) == 0)
    #expect(row(40) == nil)
    #expect(row(46) == 1)
    #expect(row(90) == 1)
    #expect(row(92) == 2)
    #expect(row(138) == nil)
  }

  @Test func theCardHasACornerAtThePointer() {
    func card(_ x: Double, _ y: Double, groups: [Int] = [2]) -> CGRect {
      ListMenuLayout(pointer: CGPoint(x: x, y: y), screen: screen, width: 210, groups: rows(groups)).card
    }
    #expect(card(100, 100) == CGRect(x: 100, y: 100, width: 210, height: 72))
    #expect(card(900, 750) == CGRect(x: 690, y: 678, width: 210, height: 72))
    // Neither above nor below it is there room.
    #expect(card(100, 400, groups: [20]).minY == 8)
    #expect(card(100, 400, groups: [50]) == CGRect(x: 100, y: 8, width: 210, height: 784))
  }

  @Test func rowsAreFoundAroundTheLines() {
    let layout = layout(groups: [2, 3])
    func row(_ y: Double, offset: Double = 0) -> Int? {
      layout.row(at: CGPoint(x: 400, y: layout.card.minY + y), offset: offset)
    }
    #expect(row(3) == nil)
    #expect(row(7) == 0)
    #expect(row(65) == 1)
    // On the line.
    #expect(row(70) == nil)
    #expect(row(76) == 2)
    #expect(row(7, offset: 30) == 1)
    #expect(row(164) == 4)
    #expect(row(167) == nil)
    #expect(layout.row(at: CGPoint(x: 380, y: layout.card.minY + 7), offset: 0) == nil)
  }
}
