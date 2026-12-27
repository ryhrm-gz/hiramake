import { CommentFormAction, type CommentFormState } from "@hiramake/protocol/window";
import { Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import { placeChanges, showPart, windowActions } from "../../app/lib/windowParts";

/**
 * Has the app show the form for a comment on `passage` at the element, for as long as the element is there. Reports what
 * the user does with it.
 */
export const ShowCommentForm = Mount.makeStream(
  "ShowCommentForm",
  { args: { id: Schema.String, passage: Schema.String } },
  (element: HTMLElement, { id }, changes) =>
    Stream.merge(
      windowActions("CommentForm", id, CommentFormAction),
      showPart(
        "CommentForm",
        Stream.zipLatestWith(changes, placeChanges(element), ({ passage }, end) => ({
          state: { passage, end } satisfies CommentFormState,
        })),
        id,
      ),
    ),
);
