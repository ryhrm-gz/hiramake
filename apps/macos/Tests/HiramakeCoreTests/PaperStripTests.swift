import CoreGraphics
import Testing

@testable import HiramakeCore

@Test func theUnfoldedStripGoesOnStraightBelowTheStem() throws {
  let slices = PaperStrip(folds: 0).slices
  let strip = try #require(slices.first)
  #expect(slices.count == 1)
  #expect(strip.points.allSatisfy { $0.y >= 858 && (263.9...406.1).contains($0.x) })
  #expect(!strip.isTurned)
}

/// What a fold leaves is what the next one begins with, so nothing jumps.
@Test func aFoldEndsWhereTheNextBegins() throws {
  for fold in 0..<2 {
    let crease = PaperStrip.creases[fold]
    let next = PaperStrip.creases[fold + 1]
    let folded = try #require(crease.bend(1, vanishingX: 512).first)
    #expect(folded.isTurned)
    let ahead = try #require(next.bend(0, vanishingX: 512).first)
    // The far end of the strip, which both have.
    for point in ahead.points.suffix(2) {
      #expect(folded.points.contains { hypot($0.x - point.x, $0.y - point.y) < 1 })
    }
  }
}

@Test func theLastFoldBringsTheEndDownToTheFootOfTheStem() throws {
  let folded = try #require(PaperStrip.creases[2].bend(1, vanishingX: 512).first)
  let foot = folded.points.map(\.y).max() ?? 0
  #expect(abs(foot - 858) < 1)
  #expect(PaperStrip(folds: 3).isFolded)
  #expect(PaperStrip(folds: 3).slices.isEmpty)
}

@Test func aStripThatIsBeingFoldedIsInOnePiece() {
  for folds in stride(from: 0.05, to: 3, by: 0.1) {
    let slices = PaperStrip(folds: folds).slices
    #expect(slices.allSatisfy { $0.points.allSatisfy { $0.x.isFinite && $0.y.isFinite } })
    #expect(!slices.isEmpty)
  }
}

@Test func thereAreThreeFoldsAtMost() {
  #expect(PaperStrip(folds: -1) == PaperStrip(folds: 0))
  #expect(PaperStrip(folds: 4) == PaperStrip(folds: 3))
  #expect(PaperStrip(folds: 2).fold == 2)
  #expect(PaperStrip(folds: 1.5).shoulder == nil)
  #expect(PaperStrip(folds: 2).shoulder != nil)
}
