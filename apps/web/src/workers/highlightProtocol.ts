import type { CodeLine, HighlightLanguage } from "../parsers/CodeHighlighter";

/** Message sent from the main thread to `highlight.worker.ts`. */
export interface HighlightRequest {
  readonly id: number;
  readonly lines: ReadonlyArray<string>;
  readonly language: HighlightLanguage;
}

/** Message sent back from `highlight.worker.ts` to the main thread. */
export interface HighlightResponse {
  readonly id: number;
  readonly lines: ReadonlyArray<CodeLine>;
}
