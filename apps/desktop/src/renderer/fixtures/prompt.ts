/**
 * What the composer's `@` and `/` menus offer, and fake query Layers that answer with it.
 */
import type { FileEntry, ProviderSkill } from "@hiramake/protocol";
import { Effect, Layer } from "effect";
import { CommandError } from "../services/Commands";
import { ProviderSkills, WorktreeFiles } from "../services/PromptQueries";

const file = (path: string): FileEntry => ({ path, kind: "file" });
const directory = (path: string): FileEntry => ({ path, kind: "directory" });

export const sampleFiles: ReadonlyArray<FileEntry> = [
  directory("apps"),
  directory("packages"),
  file("AGENTS.md"),
  file("package.json"),
  directory("apps/desktop"),
  directory("apps/server"),
  file("apps/server/src/Git.ts"),
  file("apps/server/src/Http.ts"),
  file("apps/desktop/src/renderer/index.ts"),
  file("apps/desktop/src/renderer/fixtures/git.ts"),
  file("apps/desktop/src/renderer/components/app/App.ts"),
  file("apps/desktop/src/renderer/components/kit/Tip.ts"),
  file("docs/design notes.md"),
];

export const sampleSkills: ReadonlyArray<ProviderSkill> = [
  {
    name: "effect-ts",
    description: "Use this skill when setting up a repository that uses the Effect Typescript library. (project)",
    builtin: false,
  },
  {
    name: "effect-ui",
    description:
      "effect/ui・effect/ui/html・effect/ui/kit を使うコードを書く、直す、レビューするときに使う。 (project)",
    builtin: false,
  },
  {
    name: "code-review",
    description:
      "Review the current diff, or a PR number/branch/path target, for correctness bugs at the effort level given first, before any target. Pass --comment to post findings as inline PR comments, or --fix to apply them to the working tree after the review.",
    builtin: true,
  },
  {
    name: "security-review",
    description: "Complete a security review of the pending changes on the current branch",
    builtin: true,
  },
  {
    name: "simplify",
    description: "Review the changed code for reuse and simplification, then apply the fixes.",
    builtin: true,
  },
];

export const matchSampleFiles = (query: string): ReadonlyArray<FileEntry> =>
  sampleFiles.filter((entry) => entry.path.toLowerCase().includes(query.toLowerCase()));

/** The sample files and skills. */
export const promptLayer = Layer.mergeAll(
  WorktreeFiles.toLayer(({ query }) => Effect.succeed(matchSampleFiles(query))),
  ProviderSkills.toLayer(() => Effect.succeed(sampleSkills)),
);

/** Neither answers: the menus stay in their loading state. */
export const promptLoadingLayer = Layer.mergeAll(
  WorktreeFiles.toLayer(() => Effect.never),
  ProviderSkills.toLayer(() => Effect.never),
);

/** Both fail with `message`. */
export const promptFailingLayer = (message: string) =>
  Layer.mergeAll(
    WorktreeFiles.toLayer(() => Effect.fail(new CommandError({ message }))),
    ProviderSkills.toLayer(() => Effect.fail(new CommandError({ message }))),
  );
