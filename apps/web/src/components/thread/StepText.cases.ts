import { Case } from "effect/ui/testing";
import { StepText, StepTextMessage } from "./StepText";

export const StepTextCases = Case.make(StepText, {
  step: { props: { text: "編集中 apps/web/src/components/thread/ActivityGroup.ts" } },
  short: { props: { text: "思考中" } },
  next: {
    props: { text: "実行中 $ bun run test" },
    messages: [StepTextMessage.ChangedStep({ previous: "編集中 apps/web/src/components/thread/ActivityGroup.ts" })],
  },
});
