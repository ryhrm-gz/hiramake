import { expect, test } from "bun:test";
import { ProjectRole, ProjectThreadStatuses, WorktreeSetupStatus } from "@hiramake/protocol";
import {
  FileKind,
  FileTab,
  PaneSide,
  TerminalTab,
  ToolKind,
  ToolTab,
  WindowActions,
  WindowBridge,
  WindowParts,
  WorktreeStanding,
} from "@hiramake/protocol/window";
import { Schema } from "effect";
import composerSwift from "../Sources/HiramakeCore/ComposerParts.swift" with { type: "text" };
import pageBridgeSwift from "../Sources/HiramakeCore/PageBridge.swift" with { type: "text" };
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
    repositories: Array<{ worktrees: Array<{ setupStatus: string | null; projectStatus: string | null }> }>;
  };
  const worktrees = sidebar.repositories.flatMap(({ worktrees }) => worktrees);
  const standings = worktrees.flatMap(({ projectStatus }) => (projectStatus === null ? [] : [projectStatus]));
  expect([...new Set(standings)]).toEqual([...ProjectThreadStatuses]);
  const statuses = worktrees.map(({ setupStatus }) => setupStatus);
  expect(statuses.filter((status) => status !== null)).toEqual([...WorktreeSetupStatus.literals]);
});

/** The cases of an enum in Swift, from where it begins to a line with only its closing bracket. */
const casesOf = (name: string, end: string) =>
  Array.from(
    swift
      .split(`enum ${name}`)[1]!
      .split(end)[0]!
      .matchAll(/^ +case ([\w, ]+)$/gm),
    ([, names]) => names!.split(", "),
  ).flat();

test("the app has the protocol's choices of what a pane opens, of its sides and of how a worktree stands", () => {
  expect(swift).toContain(`case ${ToolKind.literals.join(", ")}\n`);
  expect(swift).toContain(
    `enum FileKind: String, Decodable, CaseIterable, Sendable { case ${FileKind.literals.join(", ")} }`,
  );
  expect(casesOf("Standing", "\n  }")).toEqual([...WorktreeStanding.literals]);
  expect(casesOf("ProjectThreadStatus", "\n\n  public func")).toEqual([...ProjectThreadStatuses]);
  expect(composerSwift).toContain(
    `enum Role: String, Decodable, CaseIterable, Sendable { case ${ProjectRole.literals.join(", ")} }`,
  );
  expect(swift).toContain(`enum PaneSide: String, CaseIterable, Sendable { case ${PaneSide.literals.join(", ")} }`);
});

test("PageBridge uses the exact bridge names of the protocol", () => {
  const expected: Record<string, string> = {
    actionEvent: WindowBridge.actionEvent,
    frameHandler: WindowBridge.handlers.frame,
    keyboardHandler: WindowBridge.handlers.keyboard,
    deviceKey: WindowBridge.dataset.device,
    phoneDevice: WindowBridge.phoneDevice,
    languageKey: WindowBridge.dataset.language,
    inFrontKey: WindowBridge.dataset.inFront,
    windowVisibleKey: WindowBridge.dataset.windowVisible,
    openThreadKey: WindowBridge.dataset.openThread,
    openPullRequestKey: WindowBridge.dataset.openPullRequest,
    composerHeightVar: WindowBridge.cssVars.composerHeight,
    usageWidthVar: WindowBridge.cssVars.usageWidth,
    sidebarWidthVar: WindowBridge.cssVars.sidebarWidth,
    sidebarDurationVar: WindowBridge.cssVars.sidebarDuration,
    toolbarHeightVar: WindowBridge.cssVars.toolbarHeight,
  };
  for (const [name, value] of Object.entries(expected)) {
    expect(pageBridgeSwift).toContain(`public static let ${name} = ${JSON.stringify(value)}`);
  }
});
