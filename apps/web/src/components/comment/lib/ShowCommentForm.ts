import { CommentFormAction, type CommentFormState } from "@hiramake/protocol/window";
import { Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import { isWritten } from "../../../services/WrittenDrafts";
import { placeChanges, showPart, windowActions } from "../../app/lib/windowParts";

/**
 * Has the app show the form for a comment on `passage` at the element, for as long as the element is there. Reports what
 * the user does with it. While something is in the composer of the tab `composer`, the comment can only be added to it.
 */
export const ShowCommentForm = Mount.makeStream(
  "ShowCommentForm",
  { args: { id: Schema.String, passage: Schema.String, composer: Schema.String } },
  (element: HTMLElement, { id }, changes) =>
    Stream.merge(
      windowActions("CommentForm", id, CommentFormAction),
      showPart(
        "CommentForm",
        changes.pipe(
          Stream.zipLatest(placeChanges(element)),
          Stream.zipLatestWith(writtenChanges(changes), ([{ passage }, end], written) => ({
            state: { passage, end, canSend: !written } satisfies CommentFormState,
          })),
        ),
        id,
      ),
    ),
);

/** Whether something is in the composer, which is another one once another tab is shown. */
const writtenChanges = (changes: Stream.Stream<{ readonly composer: string }>): Stream.Stream<boolean> =>
  changes.pipe(
    Stream.map(({ composer }) => composer),
    Stream.changes,
    Stream.switchMap(isWritten),
  );
