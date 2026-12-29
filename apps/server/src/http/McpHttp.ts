import { Effect, Layer, Schema } from "effect";
import { McpProtocol, McpServer, Tool, Toolkit } from "effect/ai";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { artifactDirective, MCP_SERVER_NAME, SHOW_ARTIFACT } from "@hiramake/protocol/artifact";
import { CurrentCaller } from "@hiramake/protocol/cli";
import { ArtifactPreview, type Preview } from "../artifacts/ArtifactPreview";
import { CliAccess, MCP_PATH } from "../cli/CliAccess";
import { ArtifactStore } from "../store/ArtifactStore";
import { ProjectToolsLive } from "./ProjectTools";

/** Far more than a page needs that is written by hand, but too little for one with a library in it. */
const MAX_HTML_CHARS = 1_000_000;

/** A frame is as high as its page, so one that asks for the height of its frame would grow without end. */
const VIEWPORT_HEIGHT = /\d(?:[dsl]?vh|[dsl]?vb|[dsl]?vmin|[dsl]?vmax)\b/i;

const DESCRIPTION = `Shows a page live inside your reply in this chat: a chart, diagram, mockup, comparison table, small interactive demo. Use it when the user is better served by seeing something than by reading about it. Do not use it for plain text, or for code that belongs in a file.

The call alone shows nothing to the user. You get a picture of the page, on the left in the light theme and on the right in the dark one and narrow, the problems it has, and a line, \`::artifact{id="..."}\`. Look at the picture: if something is wrong, cut off, overlapping or hard to read, call this again with the whole corrected HTML. Then put the line of the version that is right in your reply where the page is to appear, exactly as returned, in a paragraph of its own and not in a code block. Do not describe the page, as the user sees it.

The page:
- One complete HTML document or fragment, with its CSS and JavaScript inline. There are no libraries: write plain JavaScript, no JSX or TypeScript.
- For bars, lines and areas, call \`chart()\`, which every page has. It draws the axes, tooltips, and a button for each series that is its legend and switches it on and off, in both themes and at any width. Add none of these yourself, also if the user asks for them:
  \`<div id="c"></div><script>chart("#c", { type: "line", unit: "ms", x: ["Mon", "Tue"], series: [{ name: "Build", data: [120, 95] }, { name: "Test", data: [80, null] }] })</script>\`
  \`type\` is "bar", "line" or "area". Optional: \`stacked: true\` (bar, area), \`horizontal: true\` (bar), \`height\` in px (240). The series get colors that are told apart in both themes. It has no title, so say above it what it shows. Call it again on the same element to draw other data. Measures in different units go into charts of their own.
- Draw everything else, such as diagrams and other kinds of charts, with SVG, canvas or HTML.
- It is offline: no CDN, external script, font, image or request works. Images only as data: URLs. No localStorage, forms, popups, iframes or links to elsewhere.
- It is as wide as the chat column, about 700px and less in a narrow window, so use fluid widths. Its frame grows with its content: never size anything by the viewport's height (vh and the like are refused), and keep what is positioned absolutely inside something with a height.
- The user has a light or a dark theme. Use these CSS variables, which follow it, for every color: --color-bg, --color-bg-2 (raised surface), --color-ui, --color-ui-2, --color-ui-3 (borders, fills), --color-tx, --color-tx-2 (secondary text), --color-tx-3 (faint marks); for series and accents --color-bl, --color-or, --color-gr, --color-ma, --color-cy, --color-ye, --color-pu, --color-re, each also as a tint with -bg, -ui (border) and -tx (text on the tint). Fonts: --font-sans, --font-mono. The background is that of the chat: leave html and body without one, and body without a margin.
- Never put secrets into it.`;

class ShowArtifactFailed extends Schema.TaggedError<ShowArtifactFailed>()("ShowArtifactFailed", {
  message: Schema.String,
}) {}

const ShowArtifact = Tool.make(SHOW_ARTIFACT, {
  description: DESCRIPTION,
  parameters: Schema.Struct({
    title: Schema.NonEmptyString.annotate({ description: "What the page shows, in a few words" }),
    html: Schema.NonEmptyString.annotate({ description: "The page's HTML, with its CSS and JavaScript inline" }),
  }),
  success: Schema.Struct({ text: Schema.String, screenshot: Schema.optional(Schema.Uint8ArrayFromBase64) }),
  failure: ShowArtifactFailed,
  dependencies: [CurrentCaller],
})
  // It changes nothing of the user's, so it is also for an agent that only plans.
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const ArtifactTools = Toolkit.make(ShowArtifact);

/** Why the page can't be shown at all, before it is even drawn. */
const refusal = (html: string): string | undefined => {
  if (html.length > MAX_HTML_CHARS) {
    return `The page is too long: ${html.length} characters, of at most ${MAX_HTML_CHARS}`;
  }
  const viewportHeight = VIEWPORT_HEIGHT.exec(html);
  if (viewportHeight !== null) {
    const near = html.slice(Math.max(0, viewportHeight.index - 30), viewportHeight.index + 10).trim();
    return `The page is sized by the viewport's height, near "${near}". Its frame is as high as its content, so use px or let the content decide`;
  }
  return undefined;
};

/** What the agent is told of its page, by how it came out. */
const answer = (id: string, preview: Exclude<Preview, { readonly _tag: "Stuck" }>): string => {
  const line = artifactDirective(id);
  if (preview._tag === "Unavailable") {
    return `The page is ready, but could not be drawn here to check it. Put this line in your reply, in a paragraph of its own:\n\n${line}`;
  }
  const picture = `The picture shows it in the light theme, and in the dark one in a narrow window.${preview.cut ? " Its lower part is not in the picture, as the page is long." : ""}`;
  return preview.problems.length === 0
    ? `The page is ready, but not shown yet. ${picture} If it looks right, put this line in your reply, in a paragraph of its own:\n\n${line}`
    : `The page has problems:\n${preview.problems.map((problem) => `- ${problem}`).join("\n")}\n\n${picture} Correct them and call this again with the whole page. Only if they do no harm, use the line of this version:\n\n${line}`;
};

const ArtifactToolsLive = ArtifactTools.toLayer(
  Effect.gen(function* () {
    const artifacts = yield* ArtifactStore;
    const previews = yield* ArtifactPreview;
    return ArtifactTools.of({
      [SHOW_ARTIFACT]: Effect.fn("ArtifactTools.show_artifact")(function* ({ html }) {
        const caller = yield* CurrentCaller;
        if (caller._tag !== "Thread") {
          return yield* new ShowArtifactFailed({ message: "Only the agent of a thread has a reply to show a page in" });
        }
        const refused = refusal(html);
        if (refused !== undefined) return yield* new ShowArtifactFailed({ message: refused });
        const preview = yield* previews.take(html);
        if (preview._tag === "Stuck") {
          return yield* new ShowArtifactFailed({
            message:
              "The page never came to rest: a script in it has an endless loop, or takes far too much time or memory",
          });
        }
        const { id } = yield* artifacts.save(caller.threadId, html);
        return {
          text: answer(id, preview),
          ...(preview._tag === "Taken" ? { screenshot: preview.screenshot } : {}),
        };
      }),
    });
  }),
);

/** Lets in the agents and terminals of `CliAccess`, by the token each was given. */
const CallerOnly = HttpRouter.middleware<{ provides: CurrentCaller }>()(
  Effect.gen(function* () {
    const access = yield* CliAccess;
    return (route) =>
      Effect.gen(function* () {
        const { authorization = "" } = (yield* HttpServerRequest.HttpServerRequest).headers;
        const caller = access.callerOf(authorization.replace(/^Bearer /, ""));
        if (caller === undefined) return HttpServerResponse.text("Unauthorized", { status: 401 });
        return yield* Effect.provideService(route, CurrentCaller, caller);
      });
  }),
);

/**
 * The tools that the server itself gives to agents, over MCP. Here is only what `hrmk` can't do as well: a tool can be
 * allowed by its name, where a command in a shell has to be asked for, and its input needs no file. Those of a project
 * are only there for its agents (`ProjectTools.ts`).
 */
export const McpHttpLive = McpServer.layerHttp({
  name: MCP_SERVER_NAME,
  version: "0.0.1",
  path: MCP_PATH,
  protocols: [McpProtocol.v2026_07_28, McpProtocol.v2025_11_25, McpProtocol.v2025_06_18, McpProtocol.v2025_03_26],
  allowSessionTermination: true,
  allowSubscriptions: false,
  registrations: Layer.mergeAll(
    McpServer.toolkit(ArtifactTools, {
      content: {
        [SHOW_ARTIFACT]: ({ text, screenshot }) => [
          ...(screenshot === undefined ? [] : [{ type: "image" as const, data: screenshot, mimeType: "image/jpeg" }]),
          { type: "text" as const, text },
        ],
      },
    }).pipe(Layer.provide(ArtifactToolsLive)),
    ProjectToolsLive,
  ),
}).pipe(Layer.provide(CallerOnly.layer));
