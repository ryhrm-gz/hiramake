import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { AppLocale } from "../../services/AppLanguage";
import { LiveThread } from "../../state/LiveThread";
import { subagentBadgeClass } from "../kit/lib/styles";
import { findSubagent } from "./lib/subagents";

/** `span`: what a subagent does, and its kind, as its line in the timeline says it. The thread's items have both. */
export const SubagentName = Html.component({
  name: "SubagentName",
  props: Schema.Struct({
    /** The thread of the agent that started it. */
    threadId: Schema.String,
    toolUseId: Schema.String,
  }),
  model: Schema.Null,
  message: UiSchema.TaggedEnum({}),
  reads: { lang: { provider: AppLocale, optional: true } },
  queries: { items: { query: LiveThread, args: ({ props: { threadId } }) => ({ threadId }) } },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { items } = h.queries;
    const subagent = AsyncResult.isSuccess(items)
      ? findSubagent(items.value, h.props.toolUseId, h.reads.lang)
      : undefined;
    return h.span
      .class("min-w-0 flex items-center gap-2")
      .children(
        subagent !== undefined && [
          h.span.attr("title", subagent.name).class("min-w-0 truncate").children(subagent.name),
          subagent.type !== null && h.span.class("shrink-0 @max-md:hidden", subagentBadgeClass).children(subagent.type),
        ],
      );
  },
});
