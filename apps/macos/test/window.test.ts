import { expect, test } from "bun:test";
import { WorktreeSetupStatus } from "@hiramake/protocol";
import {
  FileKind,
  FileTab,
  PaneSide,
  TerminalTab,
  ToolKind,
  ToolTab,
  WindowActions,
  WindowParts,
  WorktreeStanding,
} from "@hiramake/protocol/window";
import { Schema } from "effect";
import swift from "../Sources/HiramakeCore/WindowParts.swift" with { type: "text" };
import fixture from "../Tests/HiramakeCoreTests/Fixtures/window.json";

// The app has the parts of the window's frame in Swift too (`WindowParts.swift`). This and `WindowFrameTests.swift` hold
// both to the same file.

const strictly = (schema: Schema.ConstraintDecoder<unknown>, value: unknown) =>
  Schema.decodeUnknownSync(schema)(value, { onExcessProperty: "error" });

test("the fixture has each part of the window's frame, as the protocol has it", () => {
  expect(fixture.parts.map(({ part }) => part)).toEqual(Object.keys(WindowParts));
  for (const { part, state } of fixture.parts) strictly(WindowParts[part as keyof typeof WindowParts], state);
});

test("the fixture has each action, as the protocol has it", () => {
  const tags = Object.entries(WindowActions).flatMap(([part, { cases }]) =>
    Object.keys(cases).map((tag) => `${part}.${tag}`),
  );
  expect(fixture.actions.map(({ part, action }) => `${part}.${action._tag}`)).toEqual(tags);
  for (const { part, action } of fixture.actions) strictly(WindowActions[part as keyof typeof WindowActions], action);
});

test("the fixture has every choice of the protocol", () => {
  const pane = fixture.parts.find(({ part }) => part === "Pane")!.state as {
    tabs: Array<{ tool: string | null; file: string | null }>;
  };
  const tools = pane.tabs.flatMap(({ tool }) => (tool === null ? [] : [tool]));
  const terminals = tools.filter((tool) => Schema.is(TerminalTab)(tool));
  const files = tools.filter((tool) => Schema.is(FileTab)(tool));
  expect(tools).toEqual([...ToolTab.members[0].literals, ...terminals, ...files]);
  expect(terminals).toHaveLength(2);
  expect(pane.tabs.flatMap(({ file }) => (file === null ? [] : [file]))).toEqual([...FileKind.literals]);
  const sidebar = fixture.parts[0]!.state as {
    repositories: Array<{ worktrees: Array<{ setupStatus: string | null }> }>;
  };
  const statuses = sidebar.repositories.flatMap(({ worktrees }) => worktrees.map(({ setupStatus }) => setupStatus));
  expect(statuses.filter((status) => status !== null)).toEqual([...WorktreeSetupStatus.literals]);
});

test("the app has the protocol's choices of what a pane opens, of its sides and of how a worktree stands", () => {
  expect(swift).toContain(`case ${ToolKind.literals.join(", ")}\n`);
  expect(swift).toContain(`enum FileKind: String, Decodable, CaseIterable, Sendable { case ${FileKind.literals.join(", ")} }`);
  expect(Array.from(swift.split("enum Standing")[1]!.split("\n  }")[0]!.matchAll(/case (\w+)/g), ([, name]) => name!)).toEqual([
    ...WorktreeStanding.literals,
  ]);
  expect(swift).toContain(`enum PaneSide: String, CaseIterable, Sendable { case ${PaneSide.literals.join(", ")} }`);
});
