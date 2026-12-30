import CoreGraphics
import Foundation
import HiramakeCore
import Testing

@testable import HiramakeMac

@MainActor
private func tellPane(
  _ frame: WindowFrame, _ id: String, tabs: [String], active: String?, focused: Bool = true, top: Bool = true
) throws {
  let items = tabs.map { key in
    #"{"key":"\#(key)","title":"\#(key)","naming":false,"tool":null,"file":null,"provider":null,"running":false,"approvals":0,"unread":false,"failed":false}"#
  }.joined(separator: ",")
  let activeJson = active.map { "\"\($0)\"" } ?? "null"
  let json = #"{"part":"Pane","id":"\#(id)","state":{"path":"/repo","project":false,"activeKey":\#(activeJson),"tabs":[\#(items)],"focused":\#(focused),"top":\#(top),"alone":false}}"#
  try frame.receive(Data(json.utf8))
}

@MainActor
private func tellPlace(_ frame: WindowFrame, _ id: String, _ rect: CGRect) throws {
  let json = #"{"part":"PanePlace","id":"\#(id)","state":{"x":\#(rect.minX),"y":\#(rect.minY),"width":\#(rect.width),"height":\#(rect.height)}}"#
  try frame.receive(Data(json.utf8))
}

/// Two panes side by side below the toolbar, and a third below the second.
@MainActor
private func frameWithThreePanes() throws -> WindowFrame {
  let frame = WindowFrame()
  try tellPane(frame, "pane-0", tabs: ["t1", "t2"], active: "t1")
  try tellPane(frame, "pane-1", tabs: ["files"], active: "files", focused: false)
  try tellPane(frame, "pane-2", tabs: ["terminal-1"], active: "terminal-1", focused: false, top: false)
  try tellPlace(frame, "pane-0", CGRect(x: 0, y: 0, width: 600, height: 852))
  try tellPlace(frame, "pane-1", CGRect(x: 600, y: 0, width: 600, height: 452))
  try tellPlace(frame, "pane-2", CGRect(x: 600, y: 452, width: 600, height: 400))
  return frame
}

@MainActor
private func drop(_ frame: WindowFrame, at point: CGPoint, from source: String) -> PaneDrop? {
  PaneDrop(at: point, from: source, panes: frame.panes, places: frame.panePlaces, toolbarHeight: 52)
}

@MainActor
@Test func aDraggedTabLandsAmongAPanesTabsOrAtASideOfIt() throws {
  let frame = try frameWithThreePanes()
  // In the middle of another pane, and on its tabs: in the toolbar, or at the pane's own top.
  let body = CGRect(x: 600, y: 52, width: 600, height: 400)
  #expect(drop(frame, at: CGPoint(x: 900, y: 250), from: "pane-0") == PaneDrop(pane: "pane-1", side: nil, frame: body))
  #expect(drop(frame, at: CGPoint(x: 900, y: 20), from: "pane-0")?.side == nil)
  let lower = CGRect(x: 600, y: 496, width: 600, height: 356)
  #expect(drop(frame, at: CGPoint(x: 620, y: 470), from: "pane-0") == PaneDrop(pane: "pane-2", side: nil, frame: lower))

  // Near an edge it gets that half, in a pane of its own.
  #expect(
    drop(frame, at: CGPoint(x: 1150, y: 250), from: "pane-0")
      == PaneDrop(pane: "pane-1", side: .right, frame: CGRect(x: 900, y: 52, width: 300, height: 400)))
  #expect(drop(frame, at: CGPoint(x: 900, y: 90), from: "pane-0")?.side == .top)
  #expect(
    drop(frame, at: CGPoint(x: 900, y: 830), from: "pane-0")
      == PaneDrop(pane: "pane-2", side: .bottom, frame: CGRect(x: 600, y: 674, width: 600, height: 178)))
  #expect(drop(frame, at: CGPoint(x: 640, y: 700), from: "pane-0")?.side == .left)
}

@MainActor
@Test func aTabThatWouldStayWhereItIsLandsNowhere() throws {
  let frame = try frameWithThreePanes()
  // Among its own pane's tabs.
  #expect(drop(frame, at: CGPoint(x: 300, y: 400), from: "pane-0") == nil)
  #expect(drop(frame, at: CGPoint(x: 300, y: 20), from: "pane-0") == nil)
  // One of several splits its own pane.
  #expect(drop(frame, at: CGPoint(x: 560, y: 400), from: "pane-0")?.side == .right)
  // A pane's only tab has all of it already.
  #expect(drop(frame, at: CGPoint(x: 1150, y: 250), from: "pane-1") == nil)
  // Outside the page.
  #expect(drop(frame, at: CGPoint(x: 1300, y: 400), from: "pane-0") == nil)
}
