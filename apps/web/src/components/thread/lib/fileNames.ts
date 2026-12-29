import type { AssistantMessageItem, TimelineItem } from "../../../state/Timeline";
import { type FileReference, filesNamedIn, mayNameFiles } from "../../files/lib/fileReferences";

interface Known {
  readonly files: ReadonlyArray<string>;
  readonly named: ReadonlyArray<FileReference>;
}

const known = new WeakMap<AssistantMessageItem, Known>();

/**
 * The files of the thread's folder `root` that the reply names. Only a reply that grows, or another list of files, is
 * looked through again, as all replies are asked about with each piece of streamed text.
 */
export const filesNamedInReply = (
  item: AssistantMessageItem,
  root: string,
  files: ReadonlyArray<string>,
): ReadonlyArray<FileReference> => {
  const before = known.get(item);
  if (before?.files === files) return before.named;
  const named = filesNamedIn(item.text, { root, files });
  known.set(item, { files, named });
  return named;
};

/** Whether any of the items is a reply that may name a file. */
export const anyMayNameFiles = (items: ReadonlyArray<TimelineItem>): boolean =>
  items.some((item) => item._tag === "AssistantMessage" && mayNameFiles(item.text));
