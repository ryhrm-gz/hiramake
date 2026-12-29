import Foundation
import Testing

@testable import HiramakeCore

@Test func aRepositoriesIconIsACharacterOrAnImage() {
  #expect(RepositoryIcon("🚀") == .character("🚀"))
  let png = RepositoryIcon.image(Data([1, 2, 3]))
  #expect(png.text == "data:image/png;base64,AQID")
  #expect(RepositoryIcon(png.text) == png)
  // The folder.
  #expect(RepositoryIcon(nil) == nil && RepositoryIcon("") == nil && RepositoryIcon("data:image/png;base64,?") == nil)
}

@Test func theLastCharacterTypedIsTheIcon() {
  #expect(RepositoryIcon(typed: "🚀👨‍👩‍👧‍👦 ") == .character("👨‍👩‍👧‍👦"))
  #expect(RepositoryIcon(typed: " ") == nil)
}
