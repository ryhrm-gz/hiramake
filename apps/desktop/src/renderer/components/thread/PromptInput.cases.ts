import { Case } from "effect/ui/testing";
import { promptFailingLayer, promptLayer, promptLoadingLayer } from "../../fixtures/prompt";
import { FIXTURE_CWD } from "../../fixtures/workspace";
import { PromptInput } from "./PromptInput";
import { PromptInputMessage } from "./lib/PromptInputModel";

const props = (value: string) => ({
  value,
  cwd: FIXTURE_CWD,
  provider: "claude" as const,
  sendKey: "mod-enter" as const,
  placeholder: "作業内容を入力…",
  disabled: false,
  variant: "start" as const,
});
const typed = (value: string) => ({
  props: props(value),
  messages: [PromptInputMessage.UpdatedText({ value, caret: { at: value.length, typedFrom: 0 } })],
});

export const PromptInputCases = Case.make(PromptInput, {
  empty: { props: props(""), layer: promptLayer },
  mentions: {
    props: props(
      '/effect-ui @apps/desktop/src/renderer/components/app/App.ts と @package.json を直して、\n@"docs/design notes.md" と @apps/server/ も見て',
    ),
    layer: promptLayer,
  },
  files: { ...typed("@"), layer: promptLayer },
  skills: { ...typed("/"), layer: promptLayer },
  noMatch: { ...typed("@zzz"), layer: promptLayer },
  loading: { ...typed("/"), layer: promptLoadingLayer },
  failed: { ...typed("/"), layer: promptFailingLayer("Claude のスキル一覧を取得できませんでした") },
});
