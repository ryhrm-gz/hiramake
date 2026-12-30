import Foundation
import Testing

@testable import HiramakeCore

private struct ResourcesFixture: Decodable {
  let read: Resources
}

private func sampleResources() throws -> Resources {
  try JSONDecoder().decode(ResourcesFixture.self, from: fixtureData("resources")).read
}

private actor FakeSource: ResourceSource {
  private var answer: Resources?
  private(set) var reads = 0
  private(set) var stopped: [ResourceTarget] = []

  init(_ answer: Resources?) { self.answer = answer }

  func set(_ answer: Resources?) { self.answer = answer }

  func resources() throws -> Resources {
    reads += 1
    guard let answer else { throw URLError(.cannotConnectToHost) }
    return answer
  }

  func stop(_ target: ResourceTarget) { stopped.append(target) }
}

extension Resources {
  /// With another use of the CPU by some processes.
  fileprivate func with(cpu: [Int: Double]) -> Resources {
    Resources(
      worktrees: worktrees, threads: threads,
      processes: processes.map { process in
        guard let cpu = cpu[process.pid], var usage = process.usage else { return process }
        usage.cpuPercent = cpu
        return Process(
          pid: process.pid, parentPid: process.parentPid, startedAt: process.startedAt, name: process.name,
          args: process.args, owner: process.owner, usage: usage)
      })
  }
}

@Test func resourceTargetsAreSentAsTheServerReadsThem() throws {
  let targets: [ResourceTarget] = [
    .thread("t2"), .terminal("terminal-1"), .processes([.init(pid: 400, startedAt: "4000")]),
  ]
  let sent = try JSONSerialization.jsonObject(with: JSONEncoder().encode(targets)) as? NSArray
  let fixture = try JSONSerialization.jsonObject(with: fixtureData("resources")) as? NSDictionary
  #expect(sent == fixture?["targets"] as? NSArray)
}

@Test func resourcesAreToldAsTheActivityMonitorDoes() {
  let megabyte: Double = 1024 * 1024
  #expect([0, 4.26, 99.96, 243.84].map(ResourceMetric.cpu.text) == ["0.0%", "4.3%", "100%", "244%"])
  #expect([2.1, 212, 1340].map { ResourceMetric.memory.text($0 * megabyte) } == ["2.1 MB", "212 MB", "1.31 GB"])
  #expect([0, 12, 101, 1001].map(ResourceMetric.cpu.scaleEnd) == [20, 20, 200, 2000])
  let gigabytes = [0.2, 4.8, 65].map { ResourceMetric.memory.scaleEnd(for: $0 * 1024 * megabyte) }
  #expect(gigabytes.map(ResourceMetric.memory.scaleText) == ["1 GB", "6 GB", "128 GB"])
  #expect(ResourceMetric.memory.scaleText(512 * megabyte) == "0.5 GB")
}

@MainActor
@Suite struct ResourceStoreTests {
  private func opened(_ resources: Resources? = nil) async throws -> (ResourceStore, FakeSource) {
    let source = FakeSource(try resources ?? sampleResources())
    let store = ResourceStore()
    store.connect(to: source)
    await store.read()
    return (store, source)
  }

  private func outline(_ store: ResourceStore) -> [String] {
    store.rows.map { String(repeating: "  ", count: $0.depth) + $0.label + ($0.detail.isEmpty ? "" : " | \($0.detail)") }
  }

  private func row(_ label: String, in store: ResourceStore) throws -> ResourceRow {
    try #require(store.rows.first { $0.label == label })
  }

  @Test func theWorktreesAreListedWithTheirTabsByWhatTheyUse() async throws {
    let (store, _) = try await opened()
    #expect(
      outline(store) == [
        "検索を追加 | app",
        "  全文検索を追加 | Responding",
        "  Other Processes",
        "main | app",
        "  Terminal | sudo",
        "  文字をそろえる | Idle",
        "  Dev",
        "Other Worktrees",
        "  残したサーバー | Background processes",
        "hiramake | App, server, and web rendering",
      ])
    store.sort(by: .memory)
    #expect(store.rows.filter { $0.depth == 1 }.map(\.label).prefix(4) == ["全文検索を追加", "Other Processes", "文字をそろえる", "Terminal"])
    let thread = try row("全文検索を追加", in: store)
    #expect(thread.usage?.cpuPercent == 262.75)
    #expect(store.latest?.total.cpuPercent == 278.5)
  }

  @Test func aTabUnfoldsToItsProcessesAndIsDrawn() async throws {
    let (store, _) = try await opened()
    store.press(try row("全文検索を追加", in: store))
    #expect(store.selected?.label == "全文検索を追加")
    let processes = store.rows.filter { $0.depth > 1 }
    #expect(processes.map(\.label) == ["claude", "zsh", "bun", "node"])
    #expect(processes.map(\.depth) == [2, 3, 4, 2])
    // The agent ends with its thread; what it runs, and what it left behind, can be ended alone.
    #expect(processes.map(\.canStop) == [false, true, true, true])
    store.press(try row("検索を追加", in: store))
    #expect(!store.rows.contains { $0.label == "全文検索を追加" })
    store.press(try row("hiramake", in: store))
    #expect(store.rows.suffix(4).map(\.label) == ["hiramake", "Web Content", "App", "Server"])
    #expect(store.rows.suffix(4).allSatisfy { !$0.canStop })
  }

  @Test func theRowsKeepTheirPlacesUnderThePointer() async throws {
    let (store, source) = try await opened()
    func worktrees() -> [String] { store.rows.filter { $0.depth == 0 }.map(\.label) }
    #expect(worktrees().first == "検索を追加")
    store.holdsOrder = true
    await source.set(try sampleResources().with(cpu: [301: 900]))
    await store.read()
    #expect(worktrees().first == "検索を追加")
    #expect(try row("main", in: store).usage?.cpuPercent ?? 0 > 900)
    store.holdsOrder = false
    #expect(worktrees().first == "main")
  }

  @Test func theReadingsGoBackFiveMinutes() async throws {
    let (store, source) = try await opened()
    let start = Date(timeIntervalSince1970: 1_000_000)
    store.connect(to: source)
    for seconds in [0.0, 100, 200, 299, 401, 450] { await store.read { start + seconds } }
    // The one before the edge is where the line comes in.
    #expect(store.readings.map { $0.at.timeIntervalSince(start) } == [100, 200, 299, 401, 450])
    #expect(store.readings[0].usage(of: "thread:t2").cpuPercent == 262.75)
    #expect(store.readings[0].usage(of: "thread:gone") == .none)
  }

  @Test func whatWasReadStaysWhileTheServerDoesNotAnswer() async throws {
    let (store, source) = try await opened()
    await source.set(nil)
    await store.read()
    #expect(store.latest != nil)
    #expect(store.loadError != nil)
    store.connect(to: nil)
    #expect(store.latest == nil && store.rows.isEmpty && store.loadError == nil)
  }

  @Test func theServerIsAskedOnlyWhileTheWindowIsOpen() async throws {
    let source = FakeSource(try sampleResources())
    let store = ResourceStore()
    store.connect(to: source)
    #expect(await source.reads == 0)
    store.open()
    while store.latest == nil { await Task.yield() }
    #expect(await source.reads == 1)
    store.close()
    #expect(store.latest == nil && store.readings.isEmpty)
    try await Task.sleep(for: .milliseconds(50))
    #expect(await source.reads == 1)
  }

  @Test func aRowIsEndedByWhatItStandsFor() async throws {
    let (store, source) = try await opened()
    for label in ["全文検索を追加", "Terminal", "Other Processes", "hiramake", "main"] {
      await store.stop(try row(label, in: store))
    }
    #expect(
      await source.stopped == [
        .thread("t2"), .terminal("terminal-1"), .processes([.init(pid: 400, startedAt: "4000")]),
      ])
    #expect(store.stopping.isEmpty)
    #expect(try row("全文検索を追加", in: store).stopQuestion(in: .en).message.hasPrefix("The current response will be interrupted."))
    #expect(try row("全文検索を追加", in: store).stopQuestion(in: .ja).message.hasPrefix("応答は中断されます。"))
    #expect(try row("残したサーバー", in: store).stopQuestion(in: .en).title == "Terminate \"残したサーバー\"?")
    #expect(try row("残したサーバー", in: store).stopQuestion(in: .ja).title == "「残したサーバー」を終了しますか？")
  }
}
