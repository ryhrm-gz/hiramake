import { expect, test } from "bun:test";
import type { ElicitationRequest } from "@anthropic-ai/claude-agent-sdk";
import { toElicitation } from "../src/providers/elicitation";

const form = (properties: Record<string, unknown>, required?: ReadonlyArray<string>): ElicitationRequest => ({
  serverName: "linear",
  message: "Fill in",
  requestedSchema: { type: "object", properties, ...(required === undefined ? {} : { required }) },
});
const inputOf = (property: unknown) => toElicitation(form({ a: property }))?.fields[0]?.input;

test("each type of field that MCP has becomes one the UI can show", () => {
  expect(toElicitation(form({ team: { type: "string", title: "Team", description: "Whose" }, n: { type: "integer" } }, ["team"])))
    .toEqual({
      server: "linear",
      message: "Fill in",
      url: null,
      fields: [
        {
          name: "team",
          label: "Team",
          description: "Whose",
          required: true,
          input: { _tag: "Text", format: null, minLength: null, maxLength: null, initial: null },
        },
        {
          name: "n",
          label: "n",
          description: null,
          required: false,
          input: { _tag: "Number", integer: true, minimum: null, maximum: null, initial: null },
        },
      ],
    });
  expect(inputOf({ type: "string", format: "email", minLength: 3, maxLength: 9, default: "a@b" })).toEqual({
    _tag: "Text",
    format: "email",
    minLength: 3,
    maxLength: 9,
    initial: "a@b",
  });
  // One that MCP has no name for is no more than text.
  expect(inputOf({ type: "string", format: "color" })).toMatchObject({ _tag: "Text", format: null });
  expect(inputOf({ type: "number", minimum: 0, maximum: 1, default: 0.5 })).toEqual({
    _tag: "Number",
    integer: false,
    minimum: 0,
    maximum: 1,
    initial: 0.5,
  });
  expect(inputOf({ type: "boolean", default: false })).toEqual({ _tag: "YesNo", initial: false });
});

test("the values to choose from come with their labels, once each, and only they can be chosen at first", () => {
  const options = [
    { value: "a", label: "A" },
    { value: "b", label: "b" },
  ];
  expect(inputOf({ type: "string", enum: ["a", "b", "a"], enumNames: ["A"], default: "b" })).toEqual({
    _tag: "Choice",
    options,
    initial: "b",
  });
  expect(inputOf({ type: "string", oneOf: [{ const: "a", title: "A" }, { const: "b" }], default: "z" })).toEqual({
    _tag: "Choice",
    options,
    initial: null,
  });
  const items = { anyOf: [{ const: "a", title: "A" }, { const: "b" }] };
  expect(inputOf({ type: "array", items, minItems: 1, maxItems: 2, default: ["b", "z", "b"] })).toEqual({
    _tag: "Choices",
    options,
    minItems: 1,
    maxItems: 2,
    initial: ["b"],
  });
  expect(inputOf({ type: "array", items: { type: "string", enum: ["a"] } })).toMatchObject({
    options: [{ value: "a", label: "a" }],
    initial: [],
  });
});

test("one without fields only asks whether to go on, and one with others than MCP has can't be shown", () => {
  const confirm = { server: "linear", message: "Go on?", fields: [], url: null };
  expect(toElicitation({ serverName: "linear", message: "Go on?" })).toEqual(confirm);
  expect(toElicitation({ ...form({}), message: "Go on?" })).toEqual(confirm);
  expect(toElicitation(form({ a: { type: "string" }, b: { type: "object", properties: {} } }))).toBeNull();
  expect(toElicitation(form({ a: { type: "array", items: { type: "string" } } }))).toBeNull();
});

test("a page is only one that a browser opens", () => {
  const page = (url?: string) =>
    toElicitation({ serverName: "pay", message: "Sign in", mode: "url", elicitationId: "1", ...(url && { url }) });
  expect(page("https://pay.example/start?a=1")).toEqual({
    server: "pay",
    message: "Sign in",
    fields: [],
    url: "https://pay.example/start?a=1",
  });
  // The host as it is, and not as it looks.
  expect(page("https://раypal.com/")?.url).toStartWith("https://xn--");
  expect([page("javascript:alert(1)"), page("file:///etc/passwd"), page("vscode://x"), page("nope"), page()]).toEqual(
    Array(5).fill(null),
  );
});
