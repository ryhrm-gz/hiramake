import { Case } from "effect/ui/testing";
import {
  sampleFullOutput,
  sampleOutputPreview,
  toolOutputFailingLayer,
  toolOutputLayer,
  toolOutputLoadingLayer,
} from "../../fixtures/toolOutputs";
import { CutToolOutput, CutToolOutputMessage } from "./ToolCallOutput";

const props = { ...sampleOutputPreview, isError: false };
const messages = [CutToolOutputMessage.ClickedShowAll()];

export const CutToolOutputCases = Case.make(CutToolOutput, {
  preview: { props, layer: toolOutputLayer() },
  failedTool: { props: { ...props, isError: true }, layer: toolOutputLayer() },
  loading: { props, messages, layer: toolOutputLoadingLayer },
  whole: { props, messages, layer: toolOutputLayer() },
  /** Even what the server kept is cut. */
  tooLong: {
    props,
    messages,
    layer: toolOutputLayer({ output: sampleFullOutput, cut: { omittedChars: 1_234_567, tail: "\nthe last line" } }),
  },
  failed: { props, messages, layer: toolOutputFailingLayer("サーバーに接続できません") },
});
