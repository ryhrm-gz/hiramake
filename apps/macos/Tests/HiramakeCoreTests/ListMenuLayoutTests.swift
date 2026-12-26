import CoreGraphics
import Testing

@testable import HiramakeCore

private let screen = CGRect(x: 0, y: 0, width: 1000, height: 800)

private func layout(x: Double = 500, y: Double = 100, width: Double = 210, groups: [Int]) -> ListMenuLayout {
  let button = CGRect(x: x, y: y, width: 100, height: 28)
  return ListMenuLayout(button: button, screen: screen, width: width, groups: groups)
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
