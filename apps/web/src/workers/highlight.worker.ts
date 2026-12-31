import { highlightLinesAsync } from "../parsers/shikiEngine";
import type { HighlightRequest, HighlightResponse } from "./highlightProtocol";

interface WorkerScope {
  addEventListener(type: "message", listener: (event: MessageEvent<HighlightRequest>) => void): void;
  postMessage(message: HighlightResponse): void;
}

const workerScope = globalThis as unknown as WorkerScope;

workerScope.addEventListener("message", (event) => {
  const { id, lines, language } = event.data;
  void highlightLinesAsync(lines, language).then((highlighted) => {
    workerScope.postMessage({ id, lines: highlighted });
  });
});
