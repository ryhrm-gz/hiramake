import Foundation
import Testing

@testable import HiramakeCore

@Test func aProjectsIconIsACharacterOrAnImage() {
  #expect(ProjectIcon("🚀") == .character("🚀"))
  let png = ProjectIcon.image(Data([1, 2, 3]))
  #expect(png.text == "data:image/png;base64,AQID")
  #expect(ProjectIcon(png.text) == png)
  // The folder.
  #expect(ProjectIcon(nil) == nil && ProjectIcon("") == nil && ProjectIcon("data:image/png;base64,?") == nil)
}

@Test func theLastCharacterTypedIsTheIcon() {
  #expect(ProjectIcon(typed: "🚀👨‍👩‍👧‍👦 ") == .character("👨‍👩‍👧‍👦"))
  #expect(ProjectIcon(typed: " ") == nil)
}
