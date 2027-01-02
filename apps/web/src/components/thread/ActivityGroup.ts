import { Schema } from "effect";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { Button, Collapsible } from "effect/ui/kit";
import { type Language } from "@hiramake/i18n";
import { ProviderKind } from "@hiramake/protocol";
import { AppLocale, t } from "../../services/AppLanguage";
import { AssistantMessageItem, ThinkingItem, ToolCallItem } from "../../state/Timeline";
import { FileReference } from "../files/lib/fileReferences";
import { defineIcon } from "../icon/Icon";
import { LoadingIcon } from "../icon/LoadingIcon";
import { activityDuration, isNote, isBlank, type StepItem, stepLine, summarizeActivity } from "./lib/activity";
import { MarkShown } from "../kit/lib/MarkShown";
import { focusRingClass } from "../kit/lib/styles";
import { afterReveal, LeavingText, slitPlaceClass } from "../kit/SlitText";
import { FOLD, foldChevronMotionClass, foldLineClass, MOVES_HEIGHT } from "./lib/styles";
import { FoldPanel } from "./FoldPanel";
import { StepText } from "./StepText";
import { TimelineItemView } from "./TimelineItem";
import chevronRightSvg from "@hiramake/design/icons/chevron-right.svg" with { type: "text" };
import chevronUpSvg from "@hiramake/design/icons/chevron-up.svg" with { type: "text" };

const ChevronIcon = defineIcon(chevronRightSvg, { size: 12 });
const CollapseIcon = defineIcon(chevronUpSvg, { size: 14 });

/** Shown on hover, and turned down while the group is open. */
const chevronClass = `${foldChevronMotionClass} group-hover/activity:opacity-100 group-data-open/activity:opacity-100 group-data-open/activity:rotate-90`;

/** The line that opens the group, focused again when the button at the group's end closes it. */
const ActivityLine = Html.ref("ActivityLine", "button");

export const ActivityGroupMessage = UiSchema.TaggedEnum({
  ToggledActivity: { open: Schema.Boolean },
  ClickedCollapse: {},
  /** `step`: the one the agent was on last. */
  FinishedActivity: { step: Schema.String },
  FinishedReveal: {},
  ClickedFile: { reference: FileReference },
});
export type ActivityGroupMessage = typeof ActivityGroupMessage.Type;

export const ActivityGroupEvents = UiSchema.TaggedEnum({
  /** One that a note names. */
  OpenedFile: { reference: FileReference },
});

// The end of a long group can be far below its line, so closing it there would leave the user somewhere else.
const returnToLine = Command.asNoop(HtmlCommand.Focus.make({ ref: ActivityLine }));

/**
 * What the agent did between two messages, folded into a line: the step it is on while `active`, and what it did in
 * all once it is over. What it says on its way, its notes, goes by above the line while it is at work, and is among the
 * steps, which are drawn only while the group is open.
 *
 * ```
 * div
 * ├─ RecentNotes (while active, and until they are folded away)
 * └─ div activity (Collapsible root)
 *    ├─ button (trigger)  CurrentStep | ActivityTotals, then the chevron
 *    └─ div steps (panel, while open)
 *       ├─ ActivityStep (one per item with something to show)
 *       └─ CollapseButton
 * ```
 */
export const ActivityGroup = Html.component({
  name: "ActivityGroup",
  props: Schema.Struct({
    items: Schema.Array(Schema.Union([ThinkingItem, ToolCallItem, AssistantMessageItem])),
    startedAt: Schema.NullOr(Schema.String),
    active: Schema.Boolean,
    provider: ProviderKind,
    cwd: Schema.String,
    /** The files that its notes name. */
    files: Schema.Array(FileReference),
  }),
  model: Schema.Struct({
    open: Schema.Boolean,
    /** The last step, while a slit takes it away and leaves what was done in all. */
    leaving: Schema.NullOr(Schema.String),
  }),
  message: ActivityGroupMessage,
  events: ActivityGroupEvents,
  reads: { lang: { provider: AppLocale, optional: true } },
}).make({
  init: () => ({ open: false, leaving: null }),
  onPropsChange: (props, previous) =>
    previous.active && !props.active
      ? ActivityGroupMessage.FinishedActivity({ step: stepLine(previous.items, previous.cwd) })
      : undefined,
  subscriptions: ({ model }) => [
    model.leaving !== null && Subscription.make("reveal", afterReveal(ActivityGroupMessage.FinishedReveal())),
  ],
  update: {
    ToggledActivity: ($, { open }) => $.evolve({ open, leaving: null }),
    ClickedCollapse: ($) => $.evolve({ open: false }).run(returnToLine),
    // An open group's line has said what was done in all along.
    FinishedActivity: ($, { step }) => $.evolve({ leaving: $.model.open ? null : step }),
    FinishedReveal: ($) => $.evolve({ leaving: null }),
    ClickedFile: ($, { reference }) => $.emit(ActivityGroupEvents.OpenedFile({ reference })),
  },
  view: (h, { open, leaving }) => {
    const lang = h.reads.lang;
    const { items, startedAt, active, provider, cwd, files } = h.props;
    const context = { provider, cwd, files };
    const fold = Collapsible(h, {
      props: { open },
      onEmit: {
        Toggled: ({ open }) => ActivityGroupMessage.ToggledActivity({ open }),
        Settled: () => undefined,
      },
      view: (fold) =>
        fold.root(h.div.attrs({ "data-testid": "activity", [FOLD]: "" }).class("group/activity")).children(
          fold.trigger(h.button.ref(ActivityLine).class("px-2", foldLineClass)).children(
            active && LoadingIcon(h, { size: 14 }).class("text-cy"),
            active && !open
              ? CurrentStep(h, items, cwd, lang)
              : ActivityTotals(h, items, {
                  duration: active ? null : activityDuration(items, startedAt),
                  leaving: active ? null : leaving,
                  language: lang,
                }),
            h.span.attr("aria-hidden", "true").class(chevronClass).children(ChevronIcon(h)),
          ),
          fold.panel(FoldPanel(h))?.children(
            h.div.class("flex flex-col gap-2 mt-2 ml-2 pl-1 border-l border-ui").children(
              items.filter((item) => !isBlank(item)).map((item) => ActivityStep(h, item, context)),
              CollapseButton(h, lang),
            ),
          ),
        ),
    });
    return h.div.children(
      (active || leaving !== null) && RecentNotes(h, items.filter(isNote), { shown: active && !open, context }),
      fold,
    );
  },
});

/** What its steps and notes are drawn with. */
interface StepContext {
  readonly provider: ProviderKind;
  readonly cwd: string;
  readonly files: ReadonlyArray<FileReference>;
}

/** How many of the last notes there are to see while the agent is at work. */
const RECENT_NOTES = 3;

/**
 * The last notes of an agent at work, the newest at the end, right above the step it is on. A new one comes in from
 * below and takes the oldest away, so that they take up no more room as they go on. None is left unless `shown`.
 *
 * ```
 * div recent-notes  MarkShown
 * └─ RecentNote (one per note, and the one before them, which has no height)
 * ```
 */
const RecentNotes = (
  h: Html.H<ActivityGroupMessage>,
  notes: ReadonlyArray<AssistantMessageItem>,
  { shown, context }: { readonly shown: boolean; readonly context: StepContext },
) =>
  h.div
    .key("notes")
    .attr("data-testid", "recent-notes")
    // Those that are there at first, as in a thread that is only opened, don't come in one by one.
    .class("group/recent")
    .onMount(MarkShown())
    .children(
      notes
        .slice(-RECENT_NOTES - 1)
        .map((note, index, recent) => RecentNote(h, note, { age: recent.length - 1 - index, shown, context })),
    );

const noteMotionClass = "duration-300 ease-smooth-out motion-reduce:transition-none";

/**
 * `div`: a note, all of it while it is the newest, then only its first line, and at last nothing. Its room is a row of a
 * grid, which can move between all of its height and none, and `KeepAtEnd` follows that as it does a fold.
 */
const RecentNote = (
  h: Html.H<ActivityGroupMessage>,
  note: AssistantMessageItem,
  { age, shown, context }: { readonly age: number; readonly shown: boolean; readonly context: StepContext },
) => {
  const gone = !shown || age >= RECENT_NOTES;
  return h.div
    .key(`recent:${note.id}`)
    .attrs({ inert: gone ? "" : undefined, [MOVES_HEIGHT]: "" })
    .class(
      "grid transition-[grid-template-rows,padding,opacity]",
      noteMotionClass,
      age === 0 && !gone ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
      gone ? "opacity-0" : age === RECENT_NOTES - 1 ? "pb-1.5 opacity-50" : "pb-1.5",
      "group-data-shown/recent:starting:grid-rows-[0fr] group-data-shown/recent:starting:pb-0 group-data-shown/recent:starting:opacity-0",
    )
    .children(
      h.div
        .attr(MOVES_HEIGHT, "")
        .class(
          "min-w-0 overflow-clip transition-[min-height,color]",
          noteMotionClass,
          gone ? "min-h-0" : "min-h-[1.55em]",
          "group-data-shown/recent:starting:min-h-0",
          // The end of the line fades where the note goes on, so a long path must not leave it half empty.
          age > 0 && "text-tx-2 break-all mask-r-from-[calc(100%-64px)]",
        )
        .children(NoteView(h, note, `recent:${note.id}`, context)),
    );
};

const NoteView = (
  h: Html.H<ActivityGroupMessage>,
  item: AssistantMessageItem,
  key: string,
  { provider, cwd, files }: StepContext,
) =>
  TimelineItemView(h, {
    key,
    props: {
      item,
      provider,
      cwd,
      // Only its own, or a file in one note would have all of them drawn again.
      files: files.filter(({ text }) => item.text.includes(text)),
      note: true,
      mentionable: [],
    },
    onEmit: (event) =>
      event._tag === "OpenedFile" ? ActivityGroupMessage.ClickedFile({ reference: event.reference }) : undefined,
  });

/** A thought, a tool call, or a note, which stands over what the agent did next. */
const ActivityStep = (h: Html.H<ActivityGroupMessage>, item: StepItem, context: StepContext) =>
  item._tag === "AssistantMessage"
    ? h.div
        .key(item.id)
        .class("mt-1.5 first:mt-0 text-sm")
        .children(NoteView(h, item, item.id, context))
    : TimelineItemView(h, {
        key: item.id,
        props: { item, provider: context.provider, cwd: context.cwd, mentionable: [] },
      });

/** `span`: what the agent does right now, and to what. */
const CurrentStep = <M>(h: Html.H<M>, items: ReadonlyArray<StepItem>, cwd: string, language?: Language) => {
  const text = stepLine(items, cwd, language);
  return h.span
    .key("step")
    .attr("title", text)
    .class("min-w-0")
    .children(StepText(h, { key: "step", props: { text } }));
};

/**
 * How much was done, how long it took, and how many calls failed, all of which a slit leaves behind it in the place of
 * the last step (`leaving`).
 *
 * ```
 * span totals
 * ├─ span
 * │  ├─ span  (how much)
 * │  ├─ span  (how long)
 * │  └─ span  (how many failed)
 * └─ LeavingText
 * ```
 */
const ActivityTotals = <M>(
  h: Html.H<M>,
  items: ReadonlyArray<StepItem>,
  {
    duration,
    leaving,
    language,
  }: { readonly duration: string | null; readonly leaving: string | null; readonly language?: Language | undefined },
) => {
  const tr = t(language);
  const { text, failed } = summarizeActivity(items, language);
  return h.span
    .key("totals")
    .class("min-w-0 grid grid-cols-[minmax(0,max-content)]")
    .children(
      h.span
        .class("min-w-0 flex items-center gap-2", slitPlaceClass, leaving !== null && "slit-arriving")
        .children(
          h.span.class("min-w-0").children(text),
          duration !== null && h.span.class("shrink-0 text-xs tabular-nums").children(duration),
          failed > 0 &&
            h.span.class("shrink-0 text-xs text-re-tx").children(tr("activity.failedCount", { count: failed })),
        ),
      leaving !== null && LeavingText(h, leaving),
    );
};

/** Closes the group from its end, without the way back up to its line. */
const CollapseButton = (h: Html.H<ActivityGroupMessage>, language?: Language) =>
  Button(h, { onPress: ActivityGroupMessage.ClickedCollapse() })
    .class(
      "self-start inline-flex items-center gap-2 min-h-5 px-2 rounded-lg text-sm text-tx-2 cursor-pointer hover:text-tx",
      focusRingClass,
    )
    .children(CollapseIcon(h), t(language)("activity.collapse"));
