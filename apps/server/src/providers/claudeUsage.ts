import { DateTime, Effect, Option, Schema } from "effect";
import type { UsageWindow, UsageWindowKind } from "@hiramake/protocol";
import { serverMessages } from "../host/ServerLanguage";
import { UsageReadFailed } from "./ProviderAdapter";

const Limit = Schema.Struct({ utilization: Schema.NullOr(Schema.Number), resets_at: Schema.NullOr(Schema.String) });
type Limit = typeof Limit.Type;

const optionalLimit = Schema.optional(Schema.NullOr(Limit));

/** What hiramake reads of the SDK's answer, which may change with any release. */
const ClaudeUsage = Schema.Struct({
  rate_limits: Schema.NullOr(
    Schema.Struct({
      five_hour: optionalLimit,
      seven_day: optionalLimit,
      seven_day_opus: optionalLimit,
      seven_day_sonnet: optionalLimit,
      model_scoped: Schema.optional(Schema.Array(Schema.Struct({ ...Limit.fields, display_name: Schema.String }))),
    }),
  ),
});
const decode = Schema.decodeUnknownEffect(ClaudeUsage);

const window = (
  kind: UsageWindowKind,
  models: string | null,
  limit: Limit | null | undefined,
): ReadonlyArray<UsageWindow> => {
  if (limit == null || limit.utilization === null) return [];
  const resetsAt = Option.map(DateTime.make(limit.resets_at ?? ""), DateTime.formatIso);
  return [
    { kind, models, usedPercent: Math.min(100, Math.floor(limit.utilization)), resetsAt: Option.getOrNull(resetsAt) },
  ];
};

/** The limits of a claude.ai plan; none for an API key or a cloud provider. */
export const claudeUsageWindows = (answer: unknown): Effect.Effect<ReadonlyArray<UsageWindow>, UsageReadFailed> =>
  decode(answer).pipe(
    Effect.mapError(() => new UsageReadFailed({ message: serverMessages()("usage.claudeFormatChanged") })),
    Effect.map(({ rate_limits: limits }) => {
      if (limits === null) return [];
      const scoped = (limits.model_scoped ?? []).flatMap((limit) => window("weekly", limit.display_name, limit));
      return [
        ...window("fiveHour", null, limits.five_hour),
        ...window("weekly", null, limits.seven_day),
        ...(scoped.length > 0
          ? scoped
          : [
              ...window("weekly", "Opus", limits.seven_day_opus),
              ...window("weekly", "Sonnet", limits.seven_day_sonnet),
            ]),
      ];
    }),
  );
