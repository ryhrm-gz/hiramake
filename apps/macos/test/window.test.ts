import { expect, test } from "bun:test";
import { WorktreeSetupStatus } from "@hiramake/protocol";
import {
  MAX_SIDEBAR_WIDTH,
  MIN_PANE_WIDTH,
  SidePanelTab,
  TerminalTab,
  WindowActions,
  WindowParts,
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
  const sidePanel = fixture.parts.find(({ part }) => part === "SidePanel")!.state as { tabs: { items: string[] } };
  const terminals = sidePanel.tabs.items.filter((tab) => Schema.is(TerminalTab)(tab));
  expect(sidePanel.tabs.items).toEqual([...SidePanelTab.members[0].literals, ...terminals]);
  expect(terminals).toHaveLength(2);
  const sidebar = fixture.parts[0]!.state as { projects: Array<{ worktrees: Array<{ setupStatus: string | null }> }> };
  const statuses = sidebar.projects.flatMap(({ worktrees }) => worktrees.map(({ setupStatus }) => setupStatus));
  expect(statuses.filter((status) => status !== null)).toEqual([...WorktreeSetupStatus.literals]);
});

test("the app and the page have the same limits for the widths", () => {
  expect(swift).toContain(`static let maxSidebarWidth = ${MAX_SIDEBAR_WIDTH}.0`);
  expect(swift).toContain(`static let minWidth = ${MIN_PANE_WIDTH}.0`);
});
