/**
 * On what can be commented on (`FollowSelection`). Its value is where the text is from, such as a file's path, which a
 * quote of it starts with; empty where that goes without saying.
 */
export const COMMENTABLE = "data-commentable";

/** On the row of a line of code: what a diff has before the line, or nothing. Only the row's `pre` or `code` is quoted. */
export const LINE_SIGN = "data-line-sign";

/** On such a row: the line's number, of a deleted one that in the old file. */
export const LINE_NUMBER = "data-line-number";

/** On what a quote leaves out, as its first line says the same. */
export const UNQUOTED = "data-unquoted";
