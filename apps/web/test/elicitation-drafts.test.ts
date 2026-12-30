import { expect, test } from "bun:test";
import type { ElicitationField, ElicitationInput, ElicitationTextFormat } from "@hiramake/protocol";
import { buildElicitationContent, fieldAnswer, fieldValues } from "../src/components/thread/lib/elicitationDrafts";

const field = (input: ElicitationInput, required = false, name = "a"): ElicitationField => ({
  name,
  label: name,
  description: null,
  required,
  input,
});
const text = (format: ElicitationTextFormat | null, initial: string | null = null): ElicitationInput => ({
  _tag: "Text",
  format,
  minLength: null,
  maxLength: null,
  initial,
});
const number: ElicitationInput = { _tag: "Number", integer: false, minimum: 0, maximum: 10, initial: 0 };
const options = [
  { value: "x", label: "X" },
  { value: " ", label: "Blank" },
];
const choices: ElicitationInput = { _tag: "Choices", options, minItems: 1, maxItems: 1, initial: [] };

/** The answer that the values come to, or how they don't. */
const came = (input: ElicitationInput, ...values: ReadonlyArray<string>) => {
  const answer = fieldAnswer(input, values);
  return answer._tag === "Answer" ? answer.value : answer._tag;
};

test("what is typed is only an answer in the format and within the limits", () => {
  expect(came({ ...text(null), minLength: 2, maxLength: 3 } as ElicitationInput, " 👍👍 ")).toBe("👍👍");
  expect(came({ ...text(null), minLength: 2, maxLength: 3 } as ElicitationInput, "a")).toBe("Invalid");
  expect([came(text("email"), "a@b"), came(text("email"), "a b")]).toEqual(["a@b", "Invalid"]);
  expect([came(text("uri"), "https://a.b/"), came(text("uri"), "a.b")]).toEqual(["https://a.b/", "Invalid"]);
  expect([came(text("date"), "2026-12-29"), came(text("date"), "29.12.")]).toEqual(["2026-12-29", "Invalid"]);
  expect([came(number, "0"), came(number, "2.5"), came(number, "11"), came(number, "x"), came(number, " ")]).toEqual([
    0,
    2.5,
    "Invalid",
    "Invalid",
    "Empty",
  ]);
  expect(came({ ...number, integer: true } as ElicitationInput, "2.5")).toBe("Invalid");
});

test("a time goes to the browser's input in the user's own zone, and comes back as it was", () => {
  const input = text("date-time", "2026-12-29T01:30:00Z");
  const [local] = fieldValues(field(input), 0, {});
  expect(local).toMatch(/^2026-12-(28|29)T\d{2}:\d{2}$/);
  expect(came(input, local!)).toBe("2026-12-29T01:30:00.000Z");
  expect(fieldValues(field(text("date-time", "soon")), 0, {})).toEqual([""]);
});

test("a choice is an answer as it is, and as many as are asked for", () => {
  expect(came({ _tag: "YesNo", initial: null }, "false")).toBe(false);
  expect([came(choices), came(choices, "x"), came(choices, "x", " ")]).toEqual(["Empty", ["x"], "Invalid"]);
  // None is an answer too where none is needed, as the MCP server may suggest some.
  expect(came({ ...choices, minItems: null } as ElicitationInput)).toEqual([]);
});

test("a form can be sent with all that is required, and leaves out what is empty", () => {
  const fields = [
    field(text(null), true, "name"),
    field(text("email"), false, "mail"),
    field(number, false, "constructor"),
  ];
  expect(buildElicitationContent(fields, {})).toEqual({ content: { constructor: 0 } as never, isComplete: false });
  expect(buildElicitationContent(fields, { "0": ["Fox"], "2": [""] })).toEqual({
    content: { name: "Fox" },
    isComplete: true,
  });
  expect(buildElicitationContent(fields, { "0": ["Fox"], "1": ["fox"] }).isComplete).toBe(false);
});
