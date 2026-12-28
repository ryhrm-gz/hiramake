import { Case } from "effect/ui/testing";
import { NameText, NameTextMessage } from "./NameText";

export const NameTextCases = Case.make(NameText, {
  naming: { props: { text: "一覧を CSV で書き出せるようにして", naming: true } },
  named: {
    props: { text: "CSV の書き出し", naming: true },
    messages: [NameTextMessage.ChangedText({ previous: "一覧を CSV で書き出せるようにして" })],
  },
  still: { props: { text: "feat/export-csv", naming: false } },
});
