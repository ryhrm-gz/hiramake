import type { Language } from "@hiramake/i18n";
import type { ArtifactResized } from "@hiramake/protocol/artifact";
import { serverMessages } from "../host/ServerLanguage";
import theme from "../../../web/src/styles/theme.css" with { type: "text" };
import chart from "./chart.js" with { type: "text" };

/**
 * The page may run scripts, but as one of no site: it reaches neither the UI around it, which has the token, nor what
 * that keeps in `localStorage`. And it loads and sends nothing, as what an agent puts in it may come from anywhere.
 *
 * A page can still go to another address, with whatever it knows in it, which no policy of its own forbids: that is for
 * the app's window to refuse (`LinkTarget.swift`), and for the page around it in `ArtifactPreview.ts`.
 */
export const PAGE_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "media-src data: blob:",
  "font-src data:",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

export const ARTIFACT_HEADERS = {
  "cache-control": "private, max-age=31536000, immutable",
  "content-security-policy": `sandbox allow-scripts; ${PAGE_POLICY}`,
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

/** On one line: what is put before a page must not move its lines, by which an error is told. */
const onOneLine = (text: string): string => text.replaceAll(/\s*\n\s*/g, " ");

/** The UI's colors and fonts as plain CSS: `@theme` is Tailwind's. In a layer, so that whatever the page says itself wins. */
export const PAGE_STYLES = onOneLine(`${theme.replaceAll(/@theme(?: static)? \{/g, ":root {")}
@layer hiramake {
  :root { color-scheme: light dark; }
  body { margin: 0; color: var(--color-tx); font: 14px/1.55 var(--font-sans); -webkit-font-smoothing: antialiased; }
  code, pre { font-family: var(--font-mono); }
}`);

const resized = "ArtifactResized" satisfies ArtifactResized["_tag"];

/** Tells the UI how high the page is, once there is anything in it, and whenever that changes. */
const REPORT_HEIGHT = onOneLine(`(() => {
  const root = document.documentElement;
  new ResizeObserver(() => {
    const height = Math.ceil(root.getBoundingClientRect().height);
    if (height > 0) parent.postMessage({ _tag: "${resized}", height }, "*");
  }).observe(root);
})();`);

/** Our own `chart()`, for the pages that call it. One that has a function of this name itself gets its own. */
const CALLS_CHART = /\bchart\s*\(/;
const CHART = `<script>${onOneLine(chart)}</script>`;

/**
 * The document for a page's frame, with `head` in it before the page's own. What is put before the page opens the
 * document, and a parser then takes the page's own `<html>` and `<head>` as part of that, and passes over its doctype.
 */
export const artifactPage = (html: string, head = ""): string =>
  `<!doctype html><meta charset="utf-8">${head}<style>${PAGE_STYLES}</style><script>${REPORT_HEIGHT}</script>${CALLS_CHART.test(html) ? CHART : ""}${html}`;

/** What a frame shows whose page is gone, as when another thread's was named. */
export const missingArtifactPage = (lang?: Language): string =>
  artifactPage(`<p style="margin:0;color:var(--color-tx-2)">${serverMessages(lang)("artifact.expired")}</p>`);
