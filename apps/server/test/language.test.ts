import { afterEach, expect, test } from "bun:test";
import { Effect } from "effect";
import { HttpApiClient } from "effect/http-api";
import { builtInPrompt, LanguageCodes } from "@hiramake/i18n";
import {
  Api,
  defaultPromptSettings,
  type GitAction,
  type GitStatus,
  type PromptChoice,
  PromptIds,
  PromptLayouts,
  PromptVariables,
} from "@hiramake/protocol";
import { gitActionPrompt } from "../src/git/gitActionPrompts";
import { promptText } from "../src/providers/promptText";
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
  conflictsWithBase: false,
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

test("a prompt is in the app's language until the user picks one", () => {
  const promptOf = (action: GitAction, choice: PromptChoice | null = null) =>
    gitActionPrompt(action, sampleStatus, null, {
      prompts: { ...defaultPromptSettings, [action]: { choice, custom: null } },
    });
  const commit = promptOf("commit");
  expect(commit).toStartWith("# Commit\n\n## Goal\n");
  expect(commit).toContain("Write your reports and questions in English.");
  expect(promptOf("createPullRequest", "ja")).toContain("プルリクエストの本文は日本語で書く。");

  setServerLanguage("ja");
  expect(promptOf("commit")).toStartWith("# コミット\n\n## 目的\n");
  expect(promptOf("commit")).toContain("報告や質問は日本語で書く。");
  expect(promptOf("createPullRequest", "en")).toContain("Write the pull request body in English.");
});

test("every prompt has a built-in text for each of its parts, with only its own variables", () => {
  for (const language of LanguageCodes) {
    for (const id of PromptIds) {
      const texts = PromptLayouts[id].sections.flat().map((part) => builtInPrompt(language, `${id}.${part}`));
      expect(texts).not.toContain("");
      const text = texts.join("\n");
      const used = PromptVariables.filter((name) => text.includes(`{${name}}`));
      expect(used.sort()).toEqual([...PromptLayouts[id].variables].sort());
    }
  }
});

test("a prompt leaves out what is empty, and takes nothing in a value for a variable", () => {
  const custom = {
    from: "en",
    parts: { rules: "Rules", prepareMerge: " ", resolve: "{branch} {base} {remote}" },
  } as const;
  const prompts = { ...defaultPromptSettings, resolveConflicts: { choice: "custom", custom } } as const;
  const text = promptText("resolveConflicts", { prompts }, { branch: "{base}", remote: "$&" }, [
    "rules",
    "prepareMerge",
    "resolve",
  ]);
  expect(text).toBe("Rules\n\n{base} {base} $&");
});
