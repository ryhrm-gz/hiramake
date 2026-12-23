/**
 * A tool output too long for the timeline, and fake query Layers for the whole of it.
 */
import type { ToolOutput } from "@hiramake/protocol";
import { Effect } from "effect";
import { CommandError } from "../services/Commands";
import { FullToolOutput } from "../services/ToolOutputs";
import type { ToolCallItem } from "../state/Timeline";

const logLines = Array.from({ length: 2000 }, (_, i) => `${(0xabcdef0 + i).toString(16)} commit message number ${i}`);

export const sampleFullOutput = logLines.join("\n");

/** What a `ToolCallItem` has of `sampleFullOutput`. */
export const sampleOutputPreview = {
  output: `${logLines.slice(0, 100).join("\n")}\n`,
  cut: {
    seq: 1,
    omittedChars: logLines.slice(100, -100).join("\n").length + 1,
    tail: logLines.slice(-100).join("\n"),
  },
} satisfies Partial<ToolCallItem>;

export const toolOutputLayer = (full: ToolOutput = { output: sampleFullOutput }) =>
  FullToolOutput.toLayer(() => Effect.succeed(full).pipe(Effect.delay("400 millis")));

/** The whole output never comes. */
export const toolOutputLoadingLayer = FullToolOutput.toLayer(() => Effect.never);

/** Asking for the whole output fails with `message`. */
export const toolOutputFailingLayer = (message: string) =>
  FullToolOutput.toLayer(() => Effect.fail(new CommandError({ message })));
