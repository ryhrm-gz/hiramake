import type { Html } from "effect/ui/html";
import type { ProjectThreadStatus } from "@hiramake/protocol";
import questionSvg from "@hiramake/design/icons/question.svg" with { type: "text" };
import { defineIcon } from "../icon/Icon";
import { LoadingIcon } from "../icon/LoadingIcon";

const QuestionIcon = defineIcon(questionSvg, { size: 14 });

/** What marks a thread of a project that works or asks something of the user; nothing for any other. */
export const ThreadStatusMark = <M>(h: Html.H<M>, status: ProjectThreadStatus) => {
  switch (status) {
    case "working":
      return LoadingIcon(h, { size: 14 }).class("shrink-0 text-cy");
    case "needsYou":
      return QuestionIcon(h).class("text-ye");
    default:
      return false;
  }
};
