import HiramakeCore
import WebKit

/// Tells the page the key that sends a message: `data-send-key` on its root, which `AppSettings.ts` watches.
@MainActor
enum PageSendKey {
  static func set(_ sendKey: SendKey, in webView: WKWebView) {
    let script = "document.documentElement.dataset.sendKey = '\(sendKey.rawValue)'; null"
    let content = webView.configuration.userContentController
    // There is no way to replace one of them.
    let others = content.userScripts.filter { !$0.source.contains("dataset.sendKey") }
    content.removeAllUserScripts()
    others.forEach(content.addUserScript)
    content.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    webView.evaluateJavaScript(script)
  }
}
