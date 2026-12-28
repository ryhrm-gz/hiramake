import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { orderedProjects, ProviderKind, type WorkspaceState } from "@hiramake/protocol";
import { TerminalTab } from "@hiramake/protocol/window";
import type { Layout } from "../../../state/Layout";
import {
  basenameOf,
  orderedThreads,
  threadTitle,
  worktreeLabel,
  worktreeOf,
  worktreesForProject,
} from "../../../state/WorkspaceState";

/** What the rows are called: the processes are only told by the ids of what they belong to. */
export const ResourcePanelProps = Schema.Struct({
  connected: Schema.Boolean,
  /** In the order of the sidebar. */
  worktrees: Schema.Array(Schema.Struct({ path: Schema.String, label: Schema.String, project: Schema.String })),
  threads: Schema.Array(
    Schema.Struct({
      threadId: Schema.String,
      title: Schema.String,
      provider: ProviderKind,
      /** Its worktree's folder; null once that was removed. */
      path: Schema.NullOr(Schema.String),
    }),
  ),
  /** The titles of the terminals' tabs, by their ids. */
  terminals: Schema.Record(Schema.String, Schema.String),
});
export type ResourcePanelProps = typeof ResourcePanelProps.Type;

/** What the rows are sorted by, the most first. Without one they stay in their places. */
export const ResourceSort = Schema.Literals(["cpu", "memory"]);
export type ResourceSort = typeof ResourceSort.Type;

export const ResourcePanelModel = Schema.Struct({
  sort: Schema.NullOr(ResourceSort),
  /** The rows the user has folded or unfolded, by their keys: they are the other way around than at first. */
  toggled: Schema.Array(Schema.String),
});
export type ResourcePanelModel = typeof ResourcePanelModel.Type;

export const ResourcePanelMessage = UiSchema.TaggedEnum({
  ToggledRow: { key: Schema.String },
  /** Once more by the same puts the rows back in their places. */
  ClickedSort: { sort: ResourceSort },
});
export type ResourcePanelMessage = typeof ResourcePanelMessage.Type;

const terminalNumber = (tab: TerminalTab): number => Number(tab.slice("terminal-".length));

/**
 * As the app calls the tabs (`SidePanelTabs.title` in `WindowParts.swift`): by the order they were opened in, from the
 * second on.
 */
const terminalTitles = (tabs: Layout["sidePanelTabs"]): Record<string, string> =>
  Object.fromEntries(
    Object.values(tabs).flatMap(({ items }) =>
      items
        .filter((tab) => Schema.is(TerminalTab)(tab))
        .toSorted((a, b) => terminalNumber(a) - terminalNumber(b))
        .map((tab, index) => [tab, index === 0 ? "ターミナル" : `ターミナル ${index + 1}`]),
    ),
  );

/** Derives compact props, so that text streaming does not re-render the panel. */
export const buildResourcePanelProps = (
  workspace: WorkspaceState,
  tabs: Layout["sidePanelTabs"],
  connected: boolean,
): ResourcePanelProps => ({
  connected,
  worktrees: orderedProjects(workspace).flatMap((project) =>
    worktreesForProject(workspace, project).map((entry) => ({
      path: entry.path,
      label: worktreeLabel(entry),
      project: basenameOf(project.cwd),
    })),
  ),
  threads: orderedThreads(workspace).map((thread) => ({
    threadId: thread.threadId,
    title: threadTitle(thread),
    provider: thread.provider,
    path: worktreeOf(workspace, thread)?.path ?? null,
  })),
  terminals: terminalTitles(tabs),
});
