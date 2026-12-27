/** A page as an agent makes one, and a fake Layer that shows it for every id. It has no theme: the server adds that. */
import { Effect } from "effect";
import { ArtifactUrl } from "../services/Artifacts";

const page = `<!doctype html><meta charset="utf-8">
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; font: 14px/1.55 -apple-system, sans-serif; color: light-dark(#100f0f, #cecdc3); }
  button { font: inherit; }
</style>
<svg viewBox="0 0 640 180" width="100%" role="img" aria-label="ビルド時間">
  <g fill="#4385be"><rect x="20" y="90" width="80" height="70" rx="4"/><rect x="140" y="50" width="80" height="110" rx="4"/><rect x="260" y="20" width="80" height="140" rx="4"/></g>
  <line x1="0" y1="160" x2="640" y2="160" stroke="#878580"/>
</svg>
<button onclick="this.insertAdjacentHTML('afterend', '<p>もう 1 行</p>')">高さを増やす</button>
<script>
  new ResizeObserver(() => parent.postMessage({ _tag: "ArtifactResized", height: Math.ceil(document.documentElement.getBoundingClientRect().height) }, "*")).observe(document.documentElement);
</script>`;

export const artifactsLayer = ArtifactUrl.toLayer(() =>
  Effect.succeed(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`),
);
