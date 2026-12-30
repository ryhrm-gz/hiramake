import Foundation
import Testing

@testable import HiramakeCore

private func commit(_ setting: PromptSetting, in language: AppLanguage) -> String {
  setting.text("text", of: .commit, in: language)
}

private func builtIn(_ language: AppLanguage) -> String { Prompt.commit.builtIn("text", in: language) }

@Test func aPromptIsInTheAppsLanguageUntilTheUserPicksOne() {
  var setting = PromptSetting()
  #expect(setting.isStandard)
  #expect(setting.effectiveChoice(in: .ja) == .builtIn(.ja))
  #expect(commit(setting, in: .ja).hasPrefix("## 目的\n") && commit(setting, in: .en).hasPrefix("## Goal\n"))
  // Also the one that it is in already stays from then on.
  setting.choose(.builtIn(.ja), of: .commit, in: .ja)
  #expect(!setting.isStandard)
  #expect(commit(setting, in: .en) == builtIn(.ja))
}

@Test func aPromptIsTheUsersOwnOnceItIsEdited() {
  var setting = PromptSetting()
  setting.edit("text", of: .commit, to: builtIn(.ja), in: .ja)
  #expect(setting.isStandard)
  setting.edit("text", of: .commit, to: "Commit", in: .ja)
  #expect(setting == PromptSetting(choice: .custom, custom: .init(from: .ja, parts: ["text": "Commit"])))
  #expect(setting.isChanged("text", of: .commit) && commit(setting, in: .en) == "Commit")
  // It is there again after a look at another.
  setting.choose(.builtIn(.en), of: .commit, in: .ja)
  #expect(commit(setting, in: .ja) == builtIn(.en) && setting.used == nil)
  setting.choose(.custom, of: .commit, in: .ja)
  #expect(commit(setting, in: .ja) == "Commit")
}

@Test func theUsersOwnPromptBeginsWithTheOneThatIsShown() {
  var setting = PromptSetting()
  setting.choose(.builtIn(.en), of: .resolveConflicts, in: .ja)
  setting.choose(.custom, of: .resolveConflicts, in: .ja)
  #expect(setting.used?.from == .en)
  #expect(Set(setting.used?.parts.keys.map { $0 } ?? []) == Set(Prompt.resolveConflicts.parts))
  setting.edit("finishPush", of: .resolveConflicts, to: "", in: .ja)
  #expect(setting.isChanged("finishPush", of: .resolveConflicts))
  #expect(!setting.isChanged("finishNoPush", of: .resolveConflicts))
}

@Test func theVariablesOfAPromptAreFound() {
  let ranges = PromptVariable.ranges(of: [.branch, .base], in: "🌿 {branch} to {base}, {remote} and {branch}")
  #expect(ranges == [NSRange(location: 3, length: 8), NSRange(location: 36, length: 8), NSRange(location: 15, length: 6)])
}

private func summary(_ diff: PromptDiff) -> [String] {
  diff.rows.map { row in
    switch row {
    case .fold(let lines): "~\(lines.count)"
    case .line(let line):
      switch line.kind {
      case .same: " \(line.text)"
      case .removed: "-\(line.before)[\(line.changed)]\(line.after)"
      case .added: "+\(line.before)[\(line.changed)]\(line.after)"
      }
    }
  }
}

@Test func aDiffShowsTheChangedPartOfALineAndFoldsWhatIsFarFromIt() {
  let diff = PromptDiff(
    from: "a\nb\nc\nd\n- 競合は質問する。\ne\nf\ng", to: "a\nb\nc\nd\n- 競合は解決して報告する。\n- 新しい行\ne\nf\ng")
  #expect(summary(diff) == ["~2", " c", " d", "-- 競合は[質問]する。", "+- 競合は[解決して報告]する。", "+- 新しい行[]", " e", " f", " g"])
  #expect(diff.added == 2 && diff.removed == 1)
}

@Test func linesWithNothingInCommonAreNotMarked() {
  #expect(summary(PromptDiff(from: "Goal", to: "目的")) == ["-Goal[]", "+目的[]"])
  #expect(summary(PromptDiff(from: "Push.", to: "")) == ["-Push.[]"])
  #expect(PromptDiff(from: "a\nb", to: "a\nb").rows == [.fold([.init(kind: .same, before: "a"), .init(kind: .same, before: "b")])])
}
