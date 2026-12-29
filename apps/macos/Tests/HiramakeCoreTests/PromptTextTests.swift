import Foundation
import Testing

@testable import HiramakeCore

private func file(_ text: String) -> PromptPart { .mention(PromptMention(.file, text)) }
private func directory(_ text: String) -> PromptPart { .mention(PromptMention(.directory, text)) }
private func quote(_ text: String) -> PromptPart { .mention(PromptMention(.quote, text)) }
private func skill(_ text: String) -> PromptPart { .mention(PromptMention(.skill, text)) }

/// How a chip stands in the text box.
private let chip = "\u{FFFC}"

@Test func aMessageHasItsLeadingSkillAndItsFilesAsMentions() {
  #expect(
    PromptText.parse("/review @src/a.ts と @\"docs/a b.md\"\n@src/ を") == [
      skill("/review"), .text(" "), file("@src/a.ts"), .text(" と "), file("@\"docs/a b.md\""), .text("\n"),
      directory("@src/"), .text(" を"),
    ])
  #expect(PromptText.parse("\n /review") == [.text("\n "), skill("/review")])
  #expect(PromptText.parse("").isEmpty)
}

@Test(arguments: [
  "@effect/ui を使う", "me@example.com", "/usr/bin を見て", "run /review", "これ@a.ts", "@src/a.ts\"",
])
func whatIsNoMentionStaysText(value: String) {
  #expect(PromptText.parse(value) == [.text(value)])
}

@Test func aPickedFileIsAMentionWhateverItsName() {
  #expect(PromptText.parse("@Makefile を", picked: ["@Makefile"]) == [file("@Makefile"), .text(" を")])
}

@Test func aModelIsAMentionByItsNameOrElseItsId() {
  let models = [ModelMenu.Agent(provider: .antigravity, models: [ModelMenu.Model(value: "gemini-4", label: "Gemini 4")])]
  let value = "次に @model:antigravity/gemini-4 と @model:claude/opus[1m]、@a.ts"
  let parts = PromptText.parse(value, models: models)
  let named = PromptMention(.model(.antigravity, name: "Gemini 4"), "@model:antigravity/gemini-4")
  let unknown = PromptMention(.model(.claude, name: "opus[1m]"), "@model:claude/opus[1m]")
  #expect(parts == [.text("次に "), .mention(named), .text(" と "), .mention(unknown), .text("、@a.ts")])
  #expect(named.name() == "Gemini 4" && named.title() == "Gemini 4 (Antigravity)")
  #expect(PromptText.format([.text("次に"), .mention(named), .text("が")]) == "次に @model:antigravity/gemini-4 が")
  #expect(PromptText.parse("@model:other/x x@model:claude/opus") == [.text("@model:other/x x@model:claude/opus")])
}

private let login = ThreadName(threadId: "t-1", title: "Fix the login", provider: .claude)

@Test func aThreadIsAMentionByItsTitle() {
  let parts = PromptText.parse("@thread:t-1を見て、 @thread:t-2, x@thread:t-1", threads: [login])
  let (known, gone) = (PromptMention(login), PromptMention(.thread(nil), "@thread:t-2"))
  #expect(parts == [.mention(known), .text("を見て、 "), .mention(gone), .text(", x@thread:t-1")])
  #expect(known.text == "@thread:t-1" && known.name() == "Fix the login" && gone.name(in: .en) == "Thread" && gone.name(in: .ja) == "スレッド")
}

@Test func aForwardedReplyIsAQuoteThatSaysWhereItIsFrom() {
  let quote = "> @thread:t-1\n> Done.\n>\n> See @thread:t-2"
  let value = "\(quote)\n\nこれで合ってる？"
  let parts = PromptText.parse(value, picked: [quote], threads: [login])
  let reply = PromptMention(.reply(of: login), quote)
  #expect(parts == [.mention(reply), .text("これで合ってる？")])
  #expect(PromptText.format(parts) == value)
  #expect(reply.name() == "Fix the login")
  #expect(reply.title(in: .en) == "Forwarded from \"Fix the login\"\n\nDone.\n\nSee Thread")
  #expect(reply.title(in: .ja) == "「Fix the login」から転送\n\nDone.\n\nSee スレッド")
}

private let shell = TerminalName(name: "terminal-1", title: "ターミナル 1", run: nil)

@Test func aTerminalIsAMentionByItsTitle() {
  let parts = PromptText.parse("@terminal:terminal-1を見て、 @terminal:run-dev, x@terminal:terminal-1", terminals: [shell])
  let (known, gone) = (PromptMention(shell), PromptMention(.terminal(nil), "@terminal:run-dev"))
  #expect(parts == [.mention(known), .text("を見て、 "), .mention(gone), .text(", x@terminal:terminal-1")])
  #expect(known.text == "@terminal:terminal-1" && known.name() == "ターミナル 1")
  #expect(gone.name(in: .en) == "Terminal" && gone.name(in: .ja) == "ターミナル")
}

@Test func whatWasSelectedInATerminalIsAQuoteThatSaysHowLongItIs() {
  let quote = "> @terminal:terminal-1\n> 1 fail\n>\n>   at a.ts"
  let value = "\(quote)\n\nなぜ？"
  let parts = PromptText.parse(value, picked: [quote], terminals: [shell])
  let output = PromptMention(.output(of: shell), quote)
  #expect(parts == [.mention(output), .text("なぜ？")])
  #expect(PromptText.format(parts) == value)
  #expect(output.name(in: .ja) == "ターミナル 1 · 3 行" && output.name(in: .en) == "ターミナル 1 · 3 lines")
  #expect(output.title() == "ターミナル 1\n\n1 fail\n\n  at a.ts")

  let long = "> @terminal:gone\n" + (1...50).map { "> \($0)" }.joined(separator: "\n")
  let cut = PromptMention(.output(of: nil), long)
  #expect(PromptText.parse(long, picked: [long]) == [.mention(cut)])
  #expect(cut.name(in: .en) == "Terminal · 50 lines" && cut.title().hasSuffix("\n19\n20\n…"))
}

@Test func mentionsAreShortToRead() {
  #expect(PromptText.shorten("`@model:claude/opus` と @thread:t-1 で", in: .en) == "`@opus` と Thread で")
  #expect(PromptText.shorten("`@model:claude/opus` と @thread:t-1 で", in: .ja) == "`@opus` と スレッド で")
  #expect(PromptText.shorten("@terminal:run-dev を見て", in: .ja) == "ターミナル を見て")
}

@Test func aMessageIsWrittenAsItWasRead() {
  let value = "/review @src/a.ts と\n@src/ "
  #expect(PromptText.format(PromptText.parse(value)) == value)
}

@Test func aMentionIsKeptApartFromWhatTouchesIt() {
  #expect(PromptText.format([.text("見て"), file("@a.ts"), file("@b.ts"), .text("を")]) == "見て @a.ts @b.ts を")
  #expect(PromptText.format([file("@a.ts"), .text(""), .text("\nを")]) == "@a.ts\nを")
}

@Test func aPassageThatIsCommentedOnIsAMention() {
  let quotes: Set = ["> a @src/a.ts\n>\n> b", "> c"]
  let value = "見て\n\n> a @src/a.ts\n>\n> b\n\nなぜ？ @src/b.ts\n\n> c"
  let parts = PromptText.parse(value, picked: quotes)
  #expect(
    parts == [
      .text("見て\n\n"), quote("> a @src/a.ts\n>\n> b"), .text("なぜ？ "), file("@src/b.ts"), .text("\n\n"), quote("> c"),
    ])
  #expect(PromptText.format(parts) == value)
  // One of the user's own stays text.
  #expect(PromptText.parse("> d\n\n> c", picked: quotes) == [.text("> d\n\n"), quote("> c")])
  #expect(PromptText.parse("> c\n続き", picked: quotes) == [.text("> c\n続き")])
}

@Test func aQuoteHasBlankLinesAroundIt() {
  #expect(
    PromptText.format([.text("a\n"), quote("> b"), quote("> c"), .text("d"), quote("> e"), file("@f.ts")])
      == "a\n\n> b\n\n> c\n\nd\n\n> e\n\n@f.ts")
}

@Test func aQuoteIsNamedByItsTextOnOneLine() {
  let mention = PromptMention(.quote, "> a  b\n>\n> c")
  #expect(mention.name() == "“a b c”")
  #expect(mention.title() == "a  b\n\nc")
}

@Test func aMentionIsNamedByTheLastPartOfItsPath() {
  let names = [PromptMention(.file, "@\"docs/a b.md\""), PromptMention(.directory, "@apps/server/"), PromptMention(.skill, "/review")]
  #expect(names.map { $0.name() } == ["a b.md", "server", "review"])
  #expect(names.map { $0.title() } == ["docs/a b.md", "apps/server/", "/review"])
}

@Test func aPathIsWrittenAsTheServerReadsIt() {
  let entries = [
    FileEntry(path: "src/a.ts", kind: .file), FileEntry(path: "docs/a b.md", kind: .file),
    FileEntry(path: "src", kind: .directory),
  ]
  #expect(entries.map { PromptMention($0).text } == ["@src/a.ts", "@\"docs/a b.md\"", "@src/"])
}

@Test func theOuterFoldersOfADeepPathShareALevel() {
  #expect(FileEntry(path: "a.ts", kind: .file).levels == ["a.ts"])
  #expect(FileEntry(path: "a/b.ts", kind: .file).levels == ["a", "b.ts"])
  #expect(FileEntry(path: "a/b/c/d/e/f/g.ts", kind: .file).levels == ["a/b", "c", "d", "e", "f", "g.ts"])
}

@Test(arguments: [
  ("@", 0, ""), ("see @src/a", 4, "src/a"), ("これ@tip", 2, "tip"), ("＠tip", 0, "tip"), ("👍 @a", 3, "a"),
  (chip + " @b", 2, "b"), (chip + "@b", 1, "b"),
])
func anAtBeforeTheCaretFindsFiles(before: String, start: Int, query: String) throws {
  let trigger = try #require(PromptTrigger(before: before))
  #expect(trigger.kind == .file && trigger.query == query)
  #expect(trigger.range == NSRange(location: start, length: query.utf16.count + 1))
}

@Test(arguments: [("/", 0, ""), ("／rev", 0, "rev"), ("\n /rev", 2, "rev")])
func aSlashFindsSkillsAtTheStart(before: String, start: Int, query: String) throws {
  let trigger = try #require(PromptTrigger(before: before))
  #expect(trigger.kind == .skill && trigger.query == query && trigger.typed == "/" + query)
  #expect(trigger.range.location == start)
}

@Test(arguments: [
  "", "hello", "me@example", "@src/a ", "@\"docs/a b.md\"", "run /rev", "/usr/bin", "/review now", chip, chip + " /b",
])
func otherTextFindsNothing(before: String) {
  #expect(PromptTrigger(before: before) == nil)
}

@Test(arguments: [("@ti", 3, "", " "), ("これ@ti", 5, " ", " "), ("see @ti now", 7, "", ""), ("@tiを直す", 3, "", " ")])
func aPickedMentionGetsTheSpacesItNeeds(text: String, caret: Int, before: String, after: String) throws {
  let gaps = try #require(PromptTrigger(before: String(text.prefix(caret)))).gaps(in: text)
  #expect(gaps == (before, after))
}
