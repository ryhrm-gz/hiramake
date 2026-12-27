/**
 * Artifacts: pages that an agent makes and shows in its replies. It hands one to the server with a tool, and puts the
 * line it gets for it into a reply, where the UI draws the page in a frame.
 */
import { Schema } from "effect";

/** The server's own MCP server, as it is named to the agents, and its tool. */
export const MCP_SERVER_NAME = "hiramake";
export const SHOW_ARTIFACT = "show_artifact";
/** What Claude calls the tool. Its calls are in the log by this name, whichever agent made them. */
export const SHOW_ARTIFACT_CALL = `mcp__${MCP_SERVER_NAME}__${SHOW_ARTIFACT}`;

/** Where the server has the page. It takes a signed URL, as a frame can send no token. */
export const artifactPath = (id: string): string => `/artifacts/${id}`;

/** The line of a reply that the page is shown in place of. */
export const artifactDirective = (id: string): string => `::artifact{id="${id}"}`;

/** What a page in its frame tells the UI, with `postMessage`, whenever it takes more room or less. */
export const ArtifactResized = Schema.TaggedStruct("ArtifactResized", { height: Schema.Finite });
export type ArtifactResized = typeof ArtifactResized.Type;
