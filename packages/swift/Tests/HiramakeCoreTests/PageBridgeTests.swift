import Testing
import WebKit

@testable import HiramakeCore

@MainActor
@Suite struct PageBridgeTests {
  @Test func composerVariableEncodesIdBytesAsHex() {
    #expect(PageBridge.composerVariable("--composer-height", of: "a-1") == "--composer-height-612d31")
    #expect(PageBridge.composerVariable("--usage-width", of: "tab:0") == "--usage-width-7461623a30")
  }

  @Test func installsInitialLanguageAndDeviceUserScripts() {
    let configuration = WKWebViewConfiguration()
    let bridge = PageBridge(
      frame: WindowFrame(),
      language: .ja,
      configuration: configuration,
      device: PageBridge.Name.phoneDevice)
    let scripts = configuration.userContentController.userScripts
    #expect(scripts.count == 1)
    #expect(scripts[0].source.contains(#"dataset["device"] = "phone""#))
    #expect(scripts[0].source.contains(#"dataset["language"] = document.documentElement.lang = "ja""#))

    bridge.setLanguage(.en)
    let updated = configuration.userContentController.userScripts
    #expect(updated.count == 1)
    #expect(updated[0].source.contains(#"dataset["language"] = document.documentElement.lang = "en""#))
  }
}
