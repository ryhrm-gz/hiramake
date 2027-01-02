import type { GitLineChange } from "@hiramake/protocol";

const NEWLINE = 10;

/** Where the lines begin and end, or undefined where there are not as many. Their last one may have no newline. */
const placeOf = (
  content: Uint8Array,
  { start, count }: GitLineChange["from"],
): readonly [number, number] | undefined => {
  let at = 0;
  let begin = start === 1 ? 0 : undefined;
  // `line` is the one that begins at `at`.
  for (let line = 1; line < start + count; line++) {
    if (at >= content.length) return undefined;
    const end = content.indexOf(NEWLINE, at);
    at = end === -1 ? content.length : end + 1;
    if (line + 1 === start) begin = at;
  }
  return begin === undefined ? undefined : [begin, at];
};

/**
 * `content` with the lines of the change as `past` has them. They go over as they are, whatever they are encoded in and
 * end with. Undefined where there are no such lines in one of the two.
 */
export const withLinesBack = (
  content: Uint8Array,
  past: Uint8Array,
  { from, to }: GitLineChange,
): Uint8Array | undefined => {
  const now = placeOf(content, to);
  const then = placeOf(past, from);
  if (now === undefined || then === undefined) return undefined;
  return Buffer.concat([content.subarray(0, now[0]), past.subarray(...then), content.subarray(now[1])]);
};
