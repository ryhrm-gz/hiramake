import CoreGraphics
import Testing

@testable import HiramakeCore

struct TabStripLayoutTests {
  @Test func tabsShareTheRoomEvenly() {
    let layout = TabStripLayout(needs: [64, 100, 300], room: 390)
    #expect(layout.widths == [130, 130, 130])
    #expect(!layout.scrolls)
  }

  @Test func aTabKeepsWhatItNeedsWhileOthersHaveRoomToSpare() {
    let layout = TabStripLayout(needs: [60, 100, 60], room: 240)
    #expect(layout.widths == [70, 100, 70])
    #expect(!layout.scrolls)
    // The second only needs more than its share once the first has taken its own.
    #expect(TabStripLayout(needs: [100, 75, 40], room: 230).widths == [100, 75, 55])
  }

  @Test func tabsThatDoNotFitScrollWithoutEmptyEnds() {
    let layout = TabStripLayout(needs: [64, 100, 88, 300], room: 210)
    #expect(layout.widths == [64, 100, 88, 120])
    #expect(layout.scrolls)
  }

  @Test func aStripCanBeEmptyOrWithoutRoom() {
    #expect(TabStripLayout(needs: [], room: 100).widths.isEmpty)
    #expect(TabStripLayout(needs: [64, 88], room: 0).widths == [64, 88])
  }

  @Test func aDraggedTabPassesAnotherOnceItCoversHalfOfIt() {
    let layout = TabStripLayout(needs: [60, 100, 80], room: 0)
    #expect(layout.target(from: 0, offset: 49, movable: 3) == 0)
    #expect(layout.target(from: 0, offset: 50, movable: 3) == 1)
    #expect(layout.target(from: 0, offset: 140, movable: 3) == 2)
    #expect(layout.target(from: 0, offset: 1000, movable: 2) == 1)
    #expect(layout.target(from: 2, offset: -49, movable: 3) == 2)
    #expect(layout.target(from: 2, offset: -130, movable: 3) == 0)
  }

  @Test func theTabsItPassesMakeWayByItsWidth() {
    let layout = TabStripLayout(needs: [60, 100, 80], room: 0)
    #expect((0..<3).map { layout.offset(of: $0, from: 0, offset: 70, movable: 3) } == [70, -60, 0])
    #expect((0..<3).map { layout.offset(of: $0, from: 2, offset: -60, movable: 3) } == [0, 80, -60])
  }

  @Test func aDraggedTabStaysAmongThoseThatCanMove() {
    let layout = TabStripLayout(needs: [60, 100, 80], room: 0)
    #expect(layout.offset(of: 0, from: 0, offset: 500, movable: 2) == 100)
    #expect(layout.offset(of: 1, from: 1, offset: -500, movable: 2) == -60)
    #expect(layout.offset(of: 2, from: 0, offset: 500, movable: 2) == 0)
  }
}
