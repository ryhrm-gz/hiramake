import { Option, Predicate, Schema } from "effect";
import { ownToolCall } from "@hiramake/protocol/artifact";
import { OWN_TOOLS } from "../cli/agentInstructions";
import { type AcpObject, extractToolOutput, toolContentText } from "./acpSession";

/** What the user is asked with, and what Claude calls it: the page shows it with its choices. */
export const ASK_USER = "AskUserQuestion";
/** What the user approves a plan with, and what Claude calls it. */
export const EXIT_PLAN = "ExitPlanMode";

export interface GrokCall {
  readonly name: string;
  readonly input: unknown;
}

const decodeTool = Schema.decodeUnknownOption(
  Schema.Struct({ _meta: Schema.Struct({ "x.ai/tool": Schema.Struct({ name: Schema.NonEmptyString }) }) }),
);

/** Grok's name for the tool of a call. The title is the name only where a call starts, and a description later on. */
export const grokToolName = (call: AcpObject): string | undefined =>
  Option.match(decodeTool(call), {
    onNone: () =>
      call.sessionUpdate === "tool_call" && Predicate.isString(call.title) && call.title !== ""
        ? call.title
        : undefined,
    onSome: ({ _meta }) => _meta["x.ai/tool"].name,
  });

const decodeMcpCall = Schema.decodeUnknownOption(
  Schema.Struct({ tool_name: Schema.NonEmptyString, tool_input: Schema.optional(Schema.Unknown) }),
);

/**
 * The call as the log has it. All tools of MCP servers are called through one of Grok's, which has the name of the tool
 * as `server__tool`; they get the name that Claude has for them.
 */
export const grokCall = (name: string, rawInput: unknown): GrokCall => {
  const mcp = name === "use_tool" ? Option.getOrUndefined(decodeMcpCall(rawInput)) : undefined;
  if (mcp !== undefined) return { name: `mcp__${mcp.tool_name}`, input: mcp.tool_input ?? {} };
  if (!Predicate.isObject(rawInput)) return { name, input: rawInput ?? {} };
  // Which of Grok's own types the input is.
  const { variant: _, ...input } = rawInput;
  return { name, input };
};

const ownCalls: ReadonlySet<string> = new Set(OWN_TOOLS.map(ownToolCall));

/** Whether it calls one of the server's own tools, which run without being asked for. */
export const isOwnCall = ({ name }: GrokCall): boolean => ownCalls.has(name);

const decodeTodos = Schema.decodeUnknownOption(
  Schema.Struct({ TodosUpdated: Schema.Struct({ todos: Schema.Array(Schema.Unknown) }) }),
);

/** The whole list once it is changed: the call itself may have only what is new in it. */
export const todosAfter = (rawOutput: unknown): { readonly todos: ReadonlyArray<unknown> } | undefined =>
  Option.getOrUndefined(Option.map(decodeTodos(rawOutput), ({ TodosUpdated: { todos } }) => ({ todos })));

/** Where a result has its text, by the kind of tool. The `output` of a command is in bytes, with the text next to it. */
const OUTPUT_TEXTS: ReadonlyArray<ReadonlyArray<string>> = [
  ["output_for_prompt"],
  ["output", "OkayOutput"],
  ["Content", "content"],
  ["content"],
  ["text"],
  ["Result", "output"],
  ["TodosUpdated", "summary_for_prompt"],
];

const textAt = (value: unknown, path: ReadonlyArray<string>): string | undefined => {
  const found = path.reduce<unknown>((at, key) => (Predicate.isObject(at) ? at[key] : undefined), value);
  return Predicate.isString(found) ? found : undefined;
};

const decodeMatches = Schema.decodeUnknownOption(
  Schema.Struct({
    file_matches: Schema.Array(
      Schema.Struct({
        path: Schema.String,
        matches: Schema.Array(Schema.Struct({ line_number: Schema.Int, content: Schema.String })),
      }),
    ),
  }),
);

/** What a search found, a line for each, as `grep` itself has them. */
const foundLines = (rawOutput: unknown): string | undefined =>
  Option.getOrUndefined(
    Option.map(decodeMatches(rawOutput), ({ file_matches }) =>
      file_matches
        .flatMap(({ path, matches }) =>
          matches.length === 0
            ? [path]
            : matches.map(({ line_number, content }) => `${path}:${line_number}:${content}`),
        )
        .join("\n"),
    ),
  );

export const grokToolOutput = ({ rawOutput, content }: AcpObject): string =>
  toolContentText(content) ||
  (OUTPUT_TEXTS.map((path) => textAt(rawOutput, path)).find((text) => text !== undefined) ??
    foundLines(rawOutput) ??
    extractToolOutput(rawOutput, undefined));

/** The subagent that an answered call has left at work, as far as the answer names one. */
export const subagentIn = (output: string): string | undefined => /^subagent_id: (\S+)/m.exec(output)?.[1];

const Questions = Schema.Struct({
  questions: Schema.Array(
    Schema.Struct({
      question: Schema.String,
      options: Schema.Array(Schema.Struct({ label: Schema.String })),
      multiSelect: Schema.optional(Schema.NullOr(Schema.Boolean)),
    }),
  ),
});
const decodeQuestions = Schema.decodeUnknownOption(Questions);

/** The choices that `answer` is made of: those picked, in their order, and then what the user wrote. */
const pickedChoices = (options: ReadonlyArray<{ readonly label: string }>, answer: string): ReadonlyArray<string> => {
  const picked: Array<string> = [];
  let rest = answer;
  for (const { label } of options) {
    if (rest === label) return [...picked, label];
    if (!rest.startsWith(`${label}, `)) continue;
    picked.push(label);
    rest = rest.slice(label.length + 2);
  }
  return [...picked, rest];
};

/** The user's answers as Grok takes them: a list for each question, by its text. */
export const grokAnswers = (params: unknown, answers: Readonly<Record<string, string>>) =>
  Object.fromEntries(
    Option.match(decodeQuestions(params), { onNone: () => [], onSome: ({ questions }) => questions }).flatMap(
      ({ question, options, multiSelect }) => {
        const answer = answers[question];
        if (answer === undefined) return [];
        return [[question, multiSelect === true ? pickedChoices(options, answer) : [answer]] as const];
      },
    ),
  );

/** The plan without what Grok keeps of it for itself at the top of the file. */
export const planText = (content: string): string => content.replace(/^---\n[\s\S]*?\n---\n+/, "");
