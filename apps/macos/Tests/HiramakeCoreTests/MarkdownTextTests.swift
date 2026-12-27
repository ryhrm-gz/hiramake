import Testing

@testable import HiramakeCore

@Test func markdownReadsAsPlainText() {
  let reply = "## Cause\n\nThe **expiry** was not read.\n\n- `src/login.ts` checks it, see [the docs](https://example.com)\n1. Run it"
  #expect(MarkdownText.plain(reply) == "Cause\nThe expiry was not read.\n• src/login.ts checks it, see the docs\n1. Run it")
}

@Test func codeInMarkdownStaysAsItIs() {
  #expect(MarkdownText.plain("Run:\n\n```sh\n# all\n  ls **/*.ts\n```\n\nsnake_case_name") == "Run:\n# all\n  ls **/*.ts\nsnake_case_name")
}
