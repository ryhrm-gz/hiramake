import { afterEach, expect, test } from "bun:test";
import { Effect } from "effect";
import { HttpApiClient } from "effect/http-api";
import { Api, type GitStatus } from "@hiramake/protocol";
import { gitActionPrompt } from "../src/git/gitActionPrompts";
import { getServerLanguage, setServerLanguage } from "../src/host/ServerLanguage";
import { testServer } from "./server";

afterEach(() => {
  setServerLanguage("en");
});

const sampleStatus: GitStatus = {
  path: "/repo",
  branch: "feat/demo",
  headOid: "abc123",
  detached: false,
  upstream: null,
  ahead: 0,
  behind: 0,
  baseBranch: "main",
  commitsAheadOfBase: 1,
  commitsBehindBase: 0,
  push: { remote: "origin", ahead: 1, behind: 0 },
  files: [],
  totalFiles: 0,
  filesTruncated: false,
};

test("PUT /host/language switches the active server language immediately", async () => {
  const program = Effect.gen(function* () {
    const client = yield* HttpApiClient.make(Api);
    expect(getServerLanguage()).toBe("en");
    yield* client.setLanguage({ payload: { language: "ja" } });
    expect(getServerLanguage()).toBe("ja");
    yield* client.setLanguage({ payload: { language: "en" } });
    expect(getServerLanguage()).toBe("en");
  });
  await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(testServer())));
});

test("gitActionPrompt generates prompts in the active language", () => {
  setServerLanguage("en");
  const enCommit = gitActionPrompt("commit", sampleStatus, null, { coAuthor: false });
  expect(enCommit).toStartWith("# Commit\n\n## Goal\n");
  expect(enCommit).toContain("Write your reports and questions in English.");

  setServerLanguage("ja");
  const jaCommit = gitActionPrompt("commit", sampleStatus, null, { coAuthor: false });
  expect(jaCommit).toStartWith("# コミット\n\n## 目的\n");
  expect(jaCommit).toContain("報告や質問は日本語で書く。");

  const enPr = gitActionPrompt("createPullRequest", sampleStatus, null, { coAuthor: false }, "en");
  expect(enPr).toContain("Write the pull request body in English.");
  const jaPr = gitActionPrompt("createPullRequest", sampleStatus, null, { coAuthor: false }, "ja");
  expect(jaPr).toContain("プルリクエストの本文は日本語で書く。");
});
