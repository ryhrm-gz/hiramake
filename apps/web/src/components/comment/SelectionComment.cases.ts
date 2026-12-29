import { Case } from "effect/ui/testing";
import { SelectionComment, SelectionCommentMessage } from "./SelectionComment";

const selected = SelectionCommentMessage.SelectedPassage({
  passage: "サイドバーの描画を見直し、長いブランチ名がすべて省略表示されるようにしました。",
});

/**
 * At the page's corner, as nothing is selected. Select something in `ThreadPanel/typical` to see its place. The form it
 * opens is the app's, so there is none here.
 */
export const SelectionCommentCases = Case.make(SelectionComment, {
  selected: { props: { source: { _tag: "Area", id: "timeline" }, composer: "t1" }, messages: [selected] },
});
