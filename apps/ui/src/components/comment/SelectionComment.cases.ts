import { Case } from "effect/ui/testing";
import { SelectionComment, SelectionCommentMessage } from "./SelectionComment";

const selected = SelectionCommentMessage.SelectedPassage({
  passage: "サイドバーの描画を見直し、長いブランチ名がすべて省略表示されるようにしました。",
});
const written = SelectionCommentMessage.UpdatedComment({ comment: "スレッドのタイトルも同じですか？" });

const props = { area: "timeline" };

/** At the page's corner, as nothing is selected. Select something in `ThreadPanel/typical` to see its place. */
export const SelectionCommentCases = Case.make(SelectionComment, {
  selected: { props, messages: [selected] },
  empty: { props, messages: [selected, SelectionCommentMessage.RequestedOpen()] },
  written: { props, messages: [selected, SelectionCommentMessage.RequestedOpen(), written] },
});
