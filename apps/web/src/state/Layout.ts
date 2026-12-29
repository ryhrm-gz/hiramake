import { Schema } from "effect";

/**
 * What else of the page's layout is kept for the next start, beside the tabs (`OpenTabs`). The window keeps its
 * sidebar's width itself, and whether it is open.
 */
export const Layout = Schema.Struct({
  /** By their folders. */
  collapsedRepositories: Schema.Array(Schema.String),
  /** By their ids. */
  collapsedProjects: Schema.Array(Schema.String),
});
export type Layout = typeof Layout.Type;

export const defaultLayout: Layout = { collapsedRepositories: [], collapsedProjects: [] };
