import type { DiffLineKind } from "../../../parsers/DiffParser";
import type { CodeRow } from "../../code/CodeRows";
import type { DiffRow } from "./diffRows";

const LINE_LOOKS: Record<DiffLineKind, Pick<CodeRow, "rowClass" | "numberClass" | "signClass" | "changedClass">> = {
  add: {
    rowClass: "bg-gr-bg",
    numberClass: "text-gr",
    signClass: "bg-gr-bg-2 text-gr-tx",
    changedClass: "bg-gr-bg-2 rounded-xs",
  },
  delete: {
    rowClass: "bg-re-bg",
    numberClass: "text-re",
    signClass: "bg-re-bg-2 text-re-tx",
    changedClass: "bg-re-bg-2 rounded-xs",
  },
  context: { rowClass: "bg-bg", numberClass: "text-tx-3" },
  meta: { rowClass: "bg-bg text-tx-2 italic", numberClass: "text-tx-3" },
};

/** How a row of a diff is drawn, wherever there is one: in the changes' tab, and in a tool call. */
export const codeRowOf = (row: DiffRow): CodeRow =>
  row._tag === "Line"
    ? { ...LINE_LOOKS[row.kind], number: row.number, sign: row.sign, code: row.code }
    : {
        rowClass: "bg-bg-2 text-tx-2",
        numberClass: "",
        number: null,
        code: [{ text: row.text, scope: null }],
      };
