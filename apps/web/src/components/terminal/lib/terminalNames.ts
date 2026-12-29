import type { Language } from "@hiramake/i18n";
import { parseTerminalMentions, type RunName, type TerminalInfo, terminalNameOf } from "@hiramake/protocol";
import type { TerminalName } from "@hiramake/protocol/window";
import { t } from "../../../services/AppLanguage";
import type { WorktreePanes } from "../../../state/OpenTabs";
import { openTools, toolTitle } from "../../app/lib/panes";

/** What a run command is called next to the terminals, all of which are on the tab 「実行」. */
export const runTitle = ({ name }: RunName, language?: Language): string => t(language)("terminal.runTitle", { name });

/**
 * The worktree's terminals by their titles, for the messages that name some: those with a tab, in the order they were
 * opened, and the run commands that were started.
 */
export const terminalNames = (
  layout: WorktreePanes,
  terminals: ReadonlyArray<TerminalInfo>,
  language?: Language,
): ReadonlyArray<TerminalName> => {
  const shells = openTools(layout)
    .filter((tool) => terminals.some(({ terminalId, run }) => run === null && terminalId === tool))
    .map((tool) => ({ name: tool, title: toolTitle(layout, tool, language), run: null }))
    .toSorted((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  const runs = terminals.flatMap((terminal) =>
    terminal.run === null
      ? []
      : [{ name: terminalNameOf(terminal), title: runTitle(terminal.run, language), run: terminal.status }],
  );
  return [...shells, ...runs];
};

/** Those that the text names, also as the source of a quote. */
export const terminalsNamedIn = (text: string, terminals: ReadonlyArray<TerminalName>): ReadonlyArray<TerminalName> => {
  const names = parseTerminalMentions(text);
  return names.length === 0 ? [] : terminals.filter(({ name }) => names.includes(name));
};
