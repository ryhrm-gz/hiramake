import { Effect, Schema } from "effect";
import { Query } from "effect/ui";
import { ToolOutput } from "@hiramake/protocol";
import { HiramakeClient } from "./HiramakeClient";
import { CommandError, formatApiError } from "./Commands";

/** All that the server kept of an output the timeline has a preview of. `seq` is that of the tool's ToolCompleted. */
export class FullToolOutput extends Query.Service<FullToolOutput>()("hiramake/desktop/FullToolOutput", {
  args: { seq: Schema.Int },
  success: ToolOutput,
  error: CommandError,
  staleTime: "3 seconds",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HiramakeClient;
      return ({ seq }) =>
        client
          .getToolOutput({ params: { seq } })
          .pipe(Effect.mapError((err) => new CommandError({ message: formatApiError(err) })));
    }),
  );
}
