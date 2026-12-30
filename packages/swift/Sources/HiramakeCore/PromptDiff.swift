/// What differs between two texts, line by line.
public struct PromptDiff: Equatable, Sendable {
  public enum Kind: Sendable { case same, removed, added }

  /// A line, with the part of it that differs from the one it takes the place of between two that do not.
  public struct Line: Equatable, Sendable {
    public let kind: Kind
    public var before: String
    public var changed = ""
    public var after = ""

    public var text: String { before + changed + after }
  }

  public enum Row: Equatable, Sendable {
    case line(Line)
    /// Lines that are the same, away from any change.
    case fold([Line])
  }

  /// How many lines are shown around a change.
  private static let context = 2

  public let rows: [Row]
  public let added: Int
  public let removed: Int

  public init(from old: String, to new: String) {
    let lines = Self.marked(Self.lines(from: old, to: new))
    added = lines.count { $0.kind == .added }
    removed = lines.count { $0.kind == .removed }
    var rows: [Row] = []
    var folded: [Line] = []
    func unfold() {
      // A fold would take as much room as a single line.
      rows += folded.count > 1 ? [.fold(folded)] : folded.map(Row.line)
      folded = []
    }
    for (index, line) in lines.enumerated() {
      let around = max(0, index - Self.context)...min(lines.count - 1, index + Self.context)
      if lines[around].contains(where: { $0.kind != .same }) {
        unfold()
        rows.append(.line(line))
      } else {
        folded.append(line)
      }
    }
    unfold()
    self.rows = rows
  }

  /// By the longest common subsequence, with what is removed before what is added in its place.
  private static func lines(from old: String, to new: String) -> [Line] {
    let old = split(old)
    let new = split(new)
    var common = Array(repeating: Array(repeating: 0, count: new.count + 1), count: old.count + 1)
    for i in old.indices.reversed() {
      for j in new.indices.reversed() {
        common[i][j] = old[i] == new[j] ? common[i + 1][j + 1] + 1 : max(common[i + 1][j], common[i][j + 1])
      }
    }
    var lines: [Line] = []
    var (i, j) = (0, 0)
    while i < old.count || j < new.count {
      if i < old.count, j < new.count, old[i] == new[j] {
        lines.append(Line(kind: .same, before: old[i]))
        (i, j) = (i + 1, j + 1)
      } else if i < old.count, j == new.count || common[i + 1][j] >= common[i][j + 1] {
        lines.append(Line(kind: .removed, before: old[i]))
        i += 1
      } else {
        lines.append(Line(kind: .added, before: new[j]))
        j += 1
      }
    }
    return lines
  }

  /// An empty text has no line.
  private static func split(_ text: String) -> [String] {
    text.isEmpty ? [] : text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
  }

  /// Compares each removed line with the added one at the same place of the change.
  private static func marked(_ lines: [Line]) -> [Line] {
    var lines = lines
    var start = 0
    while start < lines.count {
      let end = lines[start...].firstIndex { $0.kind == .same } ?? lines.count
      let removed = (start..<end).filter { lines[$0].kind == .removed }
      let added = (start..<end).filter { lines[$0].kind == .added }
      for (old, new) in zip(removed, added) { mark(&lines, old, new) }
      start = end + 1
    }
    return lines
  }

  private static func mark(_ lines: inout [Line], _ old: Int, _ new: Int) {
    let a = Array(lines[old].before)
    let b = Array(lines[new].before)
    let shortest = min(a.count, b.count)
    var start = 0
    while start < shortest && a[start] == b[start] { start += 1 }
    var end = 0
    while end < shortest - start && a[a.count - 1 - end] == b[b.count - 1 - end] { end += 1 }
    // Two lines with next to nothing in common are not one that was changed.
    guard (start + end) * 5 >= max(a.count, b.count) else { return }
    for (index, text) in [(old, a), (new, b)] {
      lines[index].before = String(text[..<start])
      lines[index].changed = String(text[start..<(text.count - end)])
      lines[index].after = String(text[(text.count - end)...])
    }
  }
}
