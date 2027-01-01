import { Case } from "effect/ui/testing";
import { branchFile } from "../../fixtures/git";
import { turnFiles } from "../../fixtures/workspace";
import { TurnChanges, TurnChangesMessage } from "./TurnChanges";

const opened = [TurnChangesMessage.ToggledList({ open: true })];

const few = turnFiles([
  branchFile("apps/web/src/components/files/FileMarkdown.ts", "modified", 68, 4),
  branchFile("apps/web/src/parsers/MarkdownHtml.ts", "added", 1407, 0),
  branchFile("apps/web/src/parsers/OldMarkdown.ts", "deleted", 0, 212),
  branchFile("docs/getting-started.md", "renamed", 3, 1, "docs/setup.md"),
  { ...branchFile("apps/web/assets/icon.png", "modified", 0, 0), binary: true },
]);

const many = Array.from({ length: 100 }, (_, i) =>
  branchFile(`packages/generated/src/some/rather/deep/folder/values-${i + 1}.ts`, "added", i + 1, 0),
);

export const TurnChangesCases = Case.make(TurnChanges, {
  closed: { props: { changes: few } },
  open: { props: { changes: few }, messages: opened },
  single: { props: { changes: turnFiles([branchFile("apps/web/src/state/Timeline.ts", "modified", 12, 3)]) } },
  many: { props: { changes: turnFiles(many.slice(0, 15)) }, messages: opened },
  /** Of a thread whose worktree was removed: there is nowhere to open them. */
  archived: { props: { changes: few, archived: true }, messages: opened },
  /** More than the server names. */
  tooMany: {
    props: { changes: { ...turnFiles(many), files: 1_894 } },
    messages: [...opened, TurnChangesMessage.ClickedMore()],
  },
});
