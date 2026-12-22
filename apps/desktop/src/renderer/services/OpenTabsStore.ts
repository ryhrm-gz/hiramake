import { Effect, Option, Schema } from "effect";
import { Command } from "effect/ui";
import { noOpenTabs, OpenTabs } from "../state/OpenTabs";

const STORAGE_KEY = "hiramake:open-tabs";

const OpenTabsJson = Schema.fromJsonString(OpenTabs);
const decode = Schema.decodeUnknownOption(OpenTabsJson);
const encode = Schema.encodeSync(OpenTabsJson);

/** The tabs that were open when the app last ran, or none when none are saved or they don't parse. */
export const loadOpenTabs = (): OpenTabs =>
  Option.getOrElse(decode(localStorage.getItem(STORAGE_KEY)), () => noOpenTabs);

/** Keeps the open tabs for the next start. */
export class SaveOpenTabs extends Command.Service<SaveOpenTabs>()("hiramake/desktop/SaveOpenTabs", {
  args: { openTabs: OpenTabs },
}) {
  static readonly layer = this.toLayer(({ openTabs }) =>
    Effect.sync(() => localStorage.setItem(STORAGE_KEY, encode(openTabs))),
  );
}
